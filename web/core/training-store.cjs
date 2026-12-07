const { normalizePracticeQuestion, normalizeCheckedQuestion } = require("./practice-question.cjs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, randomBytes, createHmac, timingSafeEqual } = require("node:crypto");
const {hash,practiceTaskKey}=require('./practice-context.cjs');
const {snapshotOf}=require('./record-snapshot.cjs');
const {checkQuestion,deriveQuality,facts,normalizeSpec,practiceContentHash,renderSpec,RULE_VERSION}=require('./practice-checks.cjs');
const {REQUIRED_PI_CHECKS}=require('./practice-quality.cjs');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function cleanText(value, maxLength, fallback = "") {
  return String(value == null ? "" : value).trim().slice(0, maxLength) || fallback;
}

function retainedPracticeItems(record) {
  const required=[...REQUIRED_PI_CHECKS,...(record.context?.questionTypes?.length?['pi_question_type']:[])];
  const flagged=new Set(record.quality?.group?.status==='fail'?record.quality.group.reviseItemIds:[]);
  return record.questions.filter(question=>{
    const item=record.quality?.items?.find(report=>report.itemId===question.itemId);
    return item&&!flagged.has(question.itemId)&&!item.checks.some(check=>check.status==='fail')&&required.every(name=>item.checks.some(check=>check.name===name&&check.status==='pass'));
  });
}

class TrainingStore {
  constructor(rootPath) {
    this.rootPath = rootPath;
    this.historyPath = path.join(rootPath, "history.json");
    this.writeTail = Promise.resolve();
    this.initialized = false;
    this.initializing = null;
  }

  serialize(task) {
    const current = this.writeTail.then(task, task);
    this.writeTail = current.catch(() => {});
    return current;
  }

  async initialize() {
    if (this.initialized) return;
    if (this.initializing) return this.initializing;
    this.initializing = (async () => {
      await fs.mkdir(this.rootPath, { recursive: true });
      const keyPath=path.join(this.rootPath,'.checks-key');
      try { this.checkKey=await fs.readFile(keyPath); }
      catch(error){if(error.code!=='ENOENT')throw error;this.checkKey=randomBytes(32);await fs.writeFile(keyPath,this.checkKey,{flag:'wx',mode:0o600});}
      if(this.checkKey.length!==32)throw new Error('练习检查凭据无效');
      const entries = await fs.readdir(this.rootPath, { withFileTypes: true });
      await Promise.all(entries.filter((entry) => entry.isFile() && /^\.history-[0-9a-f-]+\.tmp$/i.test(entry.name)).map((entry) => fs.rm(path.join(this.rootPath, entry.name), { force: true })));
      try {
        const records = JSON.parse(await fs.readFile(this.historyPath, "utf8"));
        if (!Array.isArray(records)) throw new Error("训练历史格式无效");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        await fs.writeFile(this.historyPath, "[]\n", { flag: "wx" });
      }
      this.initialized = true;
    })();
    try { await this.initializing; }
    finally { if (!this.initialized) this.initializing = null; }
  }

  async readAll() {
    await this.initialize();
    return JSON.parse(await fs.readFile(this.historyPath, "utf8"));
  }

  async list() {
    return (await this.readAll()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async get(id) {
    if (!UUID_PATTERN.test(String(id || ""))) throw new Error("练习编号无效");
    const record = (await this.readAll()).find((item) => item.id === id);
    if (!record) throw new Error("找不到这份练习");
    return record;
  }

  async create(input) {
    return this.serialize(async () => {
      if (!input || typeof input !== "object") throw new Error("练习内容无效");
      if (!Array.isArray(input.questions) || input.questions.length < 1 || input.questions.length > 20) throw new Error("练习题数量无效");
      const questions = input.questions.map(normalizePracticeQuestion);
      const studentId = typeof input.studentId === "string" && UUID_PATTERN.test(input.studentId) ? input.studentId : null;
      const record = {
        schemaVersion: 3,
        _revision: 1,
        id: randomUUID(),
        topic: cleanText(input.topic, 120, "基础练习"),
        source: cleanText(input.source, 80, "本地基础题型模板"),
        createdAt: new Date().toISOString(),
        status: "draft",
        studentId,
        questions,
        sourceVersion: input.sourceVersion || null,
        diagnosisId: input.diagnosisId || null,
        origin: input.origin || null
      };
      await this.initialize();
      record.questions=record.questions.map(q=>({...q,itemId:randomUUID(),origin:{kind:'manual'},criterionIndexes:[]}));
      record.quality=this.uncheckedQuality(record.questions);
      this.sign(record);
      const records = await this.readAll();
      records.push(record);
      await this.writeAll(records);
      return record;
    });
  }

  async update(id, questions) {
    return this.serialize(async () => {
      if (!UUID_PATTERN.test(String(id || ""))) throw new Error("练习编号无效");
      if (!Array.isArray(questions) || questions.length < 1 || questions.length > 20) throw new Error("练习题数量无效");
      const records = await this.readAll();
      let record = records.find(item => item.id === id);
      if (!record) throw new Error("找不到这份练习");
      const oldQuality=this.validSignature(record)&&this.matchingChecks(record)?record.quality:null;
      if (record.status === "approved") {
        record = { ...record, id: randomUUID(), revisionOf: record.id, createdAt: new Date().toISOString() };
        records.push(record);
      }
      record._revision = (record._revision || 1) + 1;
      const previousQuestions=record.questions;
      record.questions=questions.map((q,index)=>{
        const previous=q.itemId?previousQuestions.find(old=>old.itemId===q.itemId):previousQuestions[index];
        if(previous?.itemId){
          const next={...previous,prompt:q.prompt,answer:q.answer,explanation:q.explanation??previous.explanation};
          if(q.removeFigure===true)delete next.figure;
          if(q.structuredEdit!==undefined){
            if(!record.context||!previous.mathSpec||!q.structuredEdit||typeof q.structuredEdit!=='object')throw new Error('这道题不支持编辑数学结构');
            const spec={...previous.mathSpec};
            for(const key of ['initial','steps','value','direction','representation','objects','target']){
              if(q.structuredEdit[key]!==undefined)spec[key]=q.structuredEdit[key];
            }
            const mathSpec=normalizeSpec(spec);
            const rendered=renderSpec(mathSpec);
            Object.assign(next,{mathSpec,proposedAnswer:String(facts(mathSpec).answer),...rendered});
            if(!rendered.figure)delete next.figure;
            const failed=checkQuestion(next,record.context).find(check=>check.status==='fail');
            if(failed)throw new Error('请调整数学结构：'+(failed.reason||failed.scope));
          }
          const unchanged=['prompt','answer','explanation','figure','mathSpec'].every(key=>hash(next[key]??null)===hash(previous[key]??null));
          return unchanged?previous:normalizeCheckedQuestion(next,index);
        }
        const normalized=normalizePracticeQuestion(q,index);
        return {...normalized,itemId:normalized.itemId||randomUUID(),origin:normalized.origin||{kind:'manual'},criterionIndexes:normalized.criterionIndexes||[]};
      });
      if(new Set(record.questions.map(question=>question.itemId)).size!==record.questions.length)throw new Error('练习中存在重复题目编号');
      if(record.context){
        record.requestedCount=record.context.count;
        record.actualCount=record.questions.length;
        record.shortage=Math.max(0,record.requestedCount-record.actualCount);
      }
      record.schemaVersion=3;
      const quality=this.uncheckedQuality(record.questions,record.context);
      const oldItems=new Map((oldQuality?.items||[]).map(item=>[item.itemId,item]));
      const items=quality.items.map(item=>{
        const previous=oldItems.get(item.itemId);
        if(previous?.contentHash===item.contentHash&&oldQuality.ruleVersion===RULE_VERSION)return previous;
        if(previous?.checks.some(check=>check.status==='fail'))item.checks.push({name:'previous_failure',status:'fail',scope:'原题已修改，需重新检查'});
        return item;
      });
      const groupUnchanged=oldQuality?.contentHash===quality.contentHash&&oldQuality.ruleVersion===RULE_VERSION;
      record.quality=deriveQuality(items,{contentHash:quality.contentHash,contextHash:quality.contextHash,ruleVersion:RULE_VERSION,
        ...(groupUnchanged&&oldQuality.group?{group:oldQuality.group}:{}),
        ...(oldQuality?.repairFailures?{repairFailures:oldQuality.repairFailures}:{})});
      record.status = "draft"; record.updatedAt = new Date().toISOString();
      this.sign(record);
      await this.writeAll(records); return record;
    });
  }

  async setStatus(id, status) {
    return this.serialize(async () => {
      if (!UUID_PATTERN.test(String(id || ""))) throw new Error("练习编号无效");
      if (!["draft", "approved"].includes(status)) throw new Error("练习状态无效");
      const records = await this.readAll();
      const record = records.find((item) => item.id === id);
      if (!record) throw new Error("找不到这份练习");
      record._revision = (record._revision || 1) + 1;
      if(status==='approved'){
        const verdict=await this.canPublish(record);
        if(!verdict.allowed)throw Object.assign(new Error('请完成题目检查与逐题核对后再发布：'+verdict.reasons.join('；')),{status:422});
        if(record.status!=='approved'&&record.context?.request?.review){
          const published=records.filter(row=>row.studentId===record.studentId&&row.status==='approved').flatMap(row=>row.questions);
          const tasks=new Set(published.map(practiceTaskKey));
          const bankIds=new Set(published.map(question=>question.questionId).filter(Boolean));
          if(record.questions.some(q=>tasks.has(practiceTaskKey(q))||bankIds.has(q.questionId))){
            throw Object.assign(new Error('这份复习包含已经发布过的题目，请换题后重新检查'),{status:409});
          }
        }
      }
      record.status = status;
      record.updatedAt = new Date().toISOString();
      this.sign(record);
      await this.writeAll(records);
      return record;
    });
  }

  view(record) { return {...record,_snapshot:snapshotOf(record)}; }

  payload(record) {
    return {schemaVersion:record.schemaVersion,status:record.status,id:record.id,studentId:record.studentId,topic:record.topic,context:record.context,quality:record.quality,questions:record.questions.map(q=>({itemId:q.itemId,contentHash:practiceContentHash(q,record.quality?.ruleVersion)}))};
  }

  sign(record) {
    record.qualitySignature=createHmac('sha256',this.checkKey).update(hash(this.payload(record))).digest('hex');
  }

  validSignature(record) {
    const actual=record.qualitySignature;
    if(typeof actual!=='string'||!/^[a-f0-9]{64}$/.test(actual))return false;
    const expected=createHmac('sha256',this.checkKey).update(hash(this.payload(record))).digest('hex');
    return timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(expected,'hex'));
  }

  async reconcileRestored() {
    const rows=await this.readAll();
    for(const record of rows){
      if(record.schemaVersion===3&&this.validSignature(record)&&this.matchingChecks(record))continue;
      // Backups carry history, but only this deployment can vouch for publication.
      if(record.status==='approved')record.restoredStatus='approved';
      record.status='draft';record.schemaVersion=3;record._revision=(record._revision||1)+1;
      delete record.qualitySignature;
      if(record.context)continue; // Rebuild its source context and checks through recheck.
      const knownFailure=Array.isArray(record.quality?.items)&&record.quality.items.some(i=>i.checks?.some(c=>c.status==='fail'));
      record.questions=record.questions.map((q,i)=>({...q,itemId:q.itemId||record.id+':'+i}));
      record.quality=this.uncheckedQuality(record.questions);
      if(knownFailure){record.quality.state='blocked';for(const item of record.quality.items){item.state='blocked';item.checks.push({name:'previous_failure',status:'fail',scope:'导入资料含有已知错误',reason:'请修改后重新检查，不能以恢复备份覆盖失败记录'});}}
      this.sign(record);
    }
    await this.writeAll(rows);
  }

  uncheckedQuality(questions,context) {
    const items=questions.map(q=>({itemId:q.itemId,contentHash:practiceContentHash(q),checks:context?[...checkQuestion(q,context),{name:'independent',status:'unknown',scope:'内容修改后需重新检查'}]:[{name:'manual_content',status:'unknown',scope:'自由题目需家长核对'}]}));
    return deriveQuality(items,{contentHash:hash(items.map(i=>({itemId:i.itemId,contentHash:i.contentHash}))),contextHash:context?.contextHash||null,ruleVersion:RULE_VERSION});
  }

  async createChecked(input) {
    return this.serialize(async()=>{
      await this.initialize();
      const prepared=structuredClone(input);
      const questions=prepared.questions.map(normalizeCheckedQuestion);
      const record={schemaVersion:3,_revision:1,id:randomUUID(),topic:cleanText(prepared.topic,120,'数学短练'),source:cleanText(prepared.source,80,'AI生成草稿'),createdAt:new Date().toISOString(),status:'draft',studentId:prepared.studentId||null,questions,context:prepared.context,quality:prepared.quality,requestedCount:prepared.requestedCount,actualCount:questions.length,shortage:prepared.shortage||0,
        ...(prepared.revisionOf?{revisionOf:prepared.revisionOf}:{}),...(prepared.recoveryKey?{recoveryKey:prepared.recoveryKey}:{})};
      if(!this.matchingChecks(record))throw new Error('题目内容与检查报告不一致');
      this.sign(record);const rows=await this.readAll();
      const existing=prepared.recoveryKey&&rows.find(row=>row.studentId===record.studentId&&row.recoveryKey===prepared.recoveryKey);
      if(existing)return this.view(existing);
      rows.push(record);await this.writeAll(rows);return this.view(record);
    });
  }

  matchingChecks(record) {
    const report=record.quality;
    const compatible=['2','3','4'].includes(report?.ruleVersion)&&(record.status==='approved'||!record.context);
    if(!report||(!compatible&&report.ruleVersion!==RULE_VERSION)||report.contextHash!==(record.context?.contextHash||null)||!Array.isArray(report.items)||report.items.length!==record.questions.length)return false;
    const seen=new Set();
    const contents=[];
    for(const q of record.questions){
      const matches=report.items.filter(i=>i.itemId===q.itemId);
      const contentHash=practiceContentHash(q,report.ruleVersion);
      if(matches.length!==1||seen.has(q.itemId)||matches[0].contentHash!==contentHash||!Array.isArray(matches[0].checks)||!matches[0].checks.length)return false;
      seen.add(q.itemId);contents.push({itemId:q.itemId,contentHash});
    }
    return report.contentHash===hash(contents);
  }

  async canAutoPublish(record) {
    if (!record.context || record.quality?.state !== 'passed' || record.shortage ||
        record.questions.length !== record.context.count || record.quality.group?.status !== 'pass' ||
        record.quality.items.some(item => item.manualReview || item.checks.some(check => check.status !== 'pass'))) return false;
    return (await this.canPublish(record)).allowed;
  }

  // Evaluate a single follow-up with the same normalized content, signatures and release gate as a short practice.
  async checkedFollowUp(prepared, studentId) {
    if (prepared.context.count !== 1 || prepared.questions.length !== 1) return null;
    await this.initialize();
    const record = {...prepared, schemaVersion:3, status:'draft', id:randomUUID(), studentId,
      questions:prepared.questions.map(normalizeCheckedQuestion)};
    this.sign(record);
    return await this.canAutoPublish(record) ? record.questions[0] : null;
  }

  async canPublish(record) {
    await this.initialize();
    if(record.schemaVersion<3&&record.status==='approved')return {allowed:true,reasons:[]};
    if(!this.validSignature(record)||!this.matchingChecks(record))return {allowed:false,reasons:['检查报告无效或内容已变化，请重新检查']};
    if(record.status==='approved'&&record.quality.ruleVersion==='2')return {allowed:true,reasons:[]};
    if(record.context){
      if(record.context.topic.sourceVersion!==require('./taxonomy.cjs').version)return {allowed:false,reasons:['知识库版本已变化']};
      if(record.context.request?.questionTypes!==undefined&&record.questions.length!==record.context.count){
        return {allowed:false,reasons:['请按所选题数补齐练习']};
      }
      const selectedTypes=record.context.questionTypes||[];
      if(selectedTypes.length&&(selectedTypes.some(type=>!record.questions.some(q=>q.questionType===type))||
        record.quality.items.some(item=>!item.checks.some(c=>c.name==='pi_question_type'&&c.status==='pass')))){
        return {allowed:false,reasons:['所选题型尚未全部覆盖或核验']};
      }
      if(record.quality.group?.status!=='pass'||!record.quality.group.reason?.trim()||!record.questions.length||
        record.quality.items.some(item=>REQUIRED_PI_CHECKS.some(name=>item.checks.filter(c=>c.name===name&&c.status==='pass').length!==1))){
        return {allowed:false,reasons:['AI 独立求解、数学、教学质量或题组验收尚未通过，请重新检查']};
      }
      if(record.quality.ruleVersion===RULE_VERSION){
        for(const item of record.quality.items){
          const evidence=item.checks.find(check=>check.name==='pi_pedagogy');
          if(!evidence?.studentAction?.trim()||evidence.shortcut?.status!=='none'||!evidence.shortcut.reason?.trim()){
            return {allowed:false,reasons:['教学验收缺少孩子的解题步骤或题面提示检查依据，请重新检查']};
          }
        }
      }
      if(record.status!=='approved'&&record.context.causes?.length){
        const coverage=record.quality.group.causeCoverage;
        const itemIds=new Set(record.questions.map(q=>q.itemId));
        const checked=Array.isArray(coverage)&&coverage.length===record.context.causes.length&&
          record.context.causes.every((_,index)=>{
            const entries=coverage.filter(entry=>entry?.causeIndex===index);
            const entry=entries[0];
            return entries.length===1&&entry.status==='pass'&&entry.reason?.trim()&&
              Array.isArray(entry.itemIds)&&entry.itemIds.length&&entry.itemIds.every(id=>itemIds.has(id));
          });
        if(!checked)return {allowed:false,reasons:['错因覆盖缺少已核对的题目，请重新检查']};
      }
      await this.assertSources?.(record.context);
    }
    const reasons=[];
    for(const item of record.quality.items){
      if(item.checks.some(c=>c.status==='fail'))reasons.push('有已知错误，必须修订并重新检查');
      const unknown=item.checks.filter(c=>c.status==='unknown');
      if(unknown.some(c=>!item.manualReview?.notes?.some(n=>n.checkName===c.name&&n.conclusion==='confirmed'&&n.basis)))reasons.push('存在尚未逐题核对的内容');
    }
    return {allowed:!reasons.length,reasons:[...new Set(reasons)]};
  }

  async attachChecks(id,expectedSnapshot,prepared,itemJobId) {
    return this.serialize(async()=>{
      const rows=await this.readAll(),record=rows.find(r=>r.id===id);
      if(!record||snapshotOf(record)!==expectedSnapshot)throw Object.assign(new Error('练习已变化，请重新打开'),{status:409});
      if(record.status==='approved')throw new Error('已发布练习请先另存草稿');
      const questions=prepared.questions.map(normalizeCheckedQuestion);
      const requestedCount=prepared.requestedCount??record.requestedCount??questions.length;
      const next={...record,context:prepared.context,questions,quality:prepared.quality,source:prepared.source||record.source,
        requestedCount,actualCount:questions.length,shortage:Math.max(0,requestedCount-questions.length),
        schemaVersion:3,updatedAt:new Date().toISOString(),_revision:(record._revision||1)+1};
      if(itemJobId)next.itemJobReceipt={id:itemJobId,revision:next._revision};
      if(!this.matchingChecks(next))throw new Error('重查报告与题目不一致');
      this.sign(next);rows[rows.indexOf(record)]=next;await this.writeAll(rows);return this.view(next);
    });
  }

  async confirmManual(id,items,expectedSnapshot,actor) {
    if(actor?.role!=='parent')throw Object.assign(new Error('只有家长可以核对题目'),{status:403});
    return this.serialize(async()=>{
      const rows=await this.readAll(),r=rows.find(x=>x.id===id);
      if(!r||snapshotOf(r)!==expectedSnapshot)throw Object.assign(new Error('练习已变化，请重新打开'),{status:409});
      if(r.status==='approved')throw new Error('已发布练习无需重复核对');
      if(r.schemaVersion<3){
        r.schemaVersion=3;r.questions=r.questions.map((q,i)=>({...q,itemId:r.id+':'+i,origin:{kind:'legacy'},criterionIndexes:[]}));r.quality=this.uncheckedQuality(r.questions);this.sign(r);
      }
      if(!this.validSignature(r)||!this.matchingChecks(r))throw new Error('请先重新检查题目');
      if(r.quality.items.some(i=>i.checks.some(c=>c.status==='fail')))throw new Error('存在已知错误，不能人工覆盖检查');
      if(!Array.isArray(items)||items.length>20)throw new Error('核对项无效');
      for(const item of items){const target=r.quality.items.find(i=>i.itemId===item.itemId);if(!target||!Array.isArray(item.notes)||item.notes.length>20)throw new Error('核对项无效');
        const notes=item.notes.map(n=>{if(!target.checks.some(c=>c.name===n.checkName&&c.status==='unknown')||[...REQUIRED_PI_CHECKS,'pi_question_type'].includes(n.checkName)||n.conclusion!=='confirmed'||!String(n.basis||'').trim()||String(n.basis).length>400)throw new Error('请核对具体项目并记录依据');return {checkName:n.checkName,conclusion:'confirmed',basis:String(n.basis).trim()};});
        const changed=new Set(notes.map(n=>n.checkName));
        if(!notes.length||changed.size!==notes.length)throw new Error('核对项为空或重复');
        const retained=(target.manualReview?.notes||[]).filter(n=>!changed.has(n.checkName));
        target.manualReview={checkedBy:actor.userId||'desktop-parent',checkedAt:new Date().toISOString(),notes:[...retained,...notes]};
      }
      r._revision=(r._revision||1)+1;this.sign(r);await this.writeAll(rows);return this.view(r);
    });
  }

  async writeAll(records) {
    await fs.mkdir(this.rootPath, { recursive: true });
    const temporary = path.join(this.rootPath, ".history-" + randomUUID() + ".tmp");
    await fs.writeFile(temporary, JSON.stringify(records, null, 2) + "\n", { flag: "wx" });
    await fs.rename(temporary, this.historyPath);
  }
}

module.exports = { TrainingStore, UUID_PATTERN, retainedPracticeItems };
