const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { UUID_PATTERN } = require('./training-store.cjs');
const { snapshotOf } = require('./record-snapshot.cjs');
const { shuffledChoices, diagnosisReference, diagnosisChoiceResponse } = require('./diagnosis-choice-view.cjs');
const {checkAnswer,onlineFormat,localDate}=require('./practice-coaching.cjs');
const currentTaxonomy = require('./taxonomy.cjs');
const {lastSeenSelfStudyQuestions}=require('./self-study-history.cjs');
const text = (value, length = 6000) => String(value ?? '').trim().slice(0, length);

// Preserve the first reference or hint seen each day, including after undo.
function noteChildExposure(record,qid,at){
  const exposures=record.assistanceAt||={};
  const dates=[].concat(exposures[qid]||[]);
  const day=localDate(at),index=dates.findIndex(value=>localDate(value)===day);
  if(index>=0&&dates[index]<=at)return false;
  if(index<0)dates.push(at);else dates[index]=at;
  exposures[qid]=dates;
  return true;
}

function validateLearningRecord(record) {
  if (!record || record.schemaVersion !== 1 || !UUID_PATTERN.test(record.id || '') || !UUID_PATTERN.test(record.studentId || '') || !['diagnosis','help','practice','mastery','report'].includes(record.kind)) throw new Error('学习记录格式无效');
  if (record.kind === 'practice' && (!UUID_PATTERN.test(record.trainingId || '') || !record.items || typeof record.items !== 'object' || Array.isArray(record.items) || Object.keys(record.items).length > 60 || Object.values(record.items).some(item => !item || !Array.isArray(item.attempts) || item.attempts.length > 30 || !Number.isInteger(item.hintLevel) || item.hintLevel < 0 || item.hintLevel > 3 || item.attempts.some(a => !a || !['correct','wrong'].includes(a.result) || !Number.isFinite(Date.parse(a.at)) || !Number.isInteger(a.hintLevel) || a.hintLevel < 0 || a.hintLevel > 3 || (a.confidence !== null && a.confidence !== undefined && ![1,2,3].includes(a.confidence)))))) throw new Error('练习作答记录格式无效');
  if (record.kind === 'practice' && record.receipts !== undefined && (!record.receipts || typeof record.receipts !== 'object' || Array.isArray(record.receipts) || Object.entries(record.receipts).some(([id,receipt]) => !UUID_PATTERN.test(id) || !receipt || typeof receipt.digest !== 'string' || !/^[a-f0-9]{64}$/.test(receipt.digest) || typeof receipt.questionKey !== 'string' || !Object.hasOwn(record.items,receipt.questionKey) || !receipt.result || typeof receipt.result !== 'object' || Array.isArray(receipt.result)))) throw new Error('练习操作回执格式无效');
  if (record.kind === 'mastery' && (!record.overrides || typeof record.overrides !== 'object' || Array.isArray(record.overrides) || Object.keys(record.overrides).length > 2000 || Object.values(record.overrides).some(o => !o || !['mastered','learning'].includes(o.state)))) throw new Error('掌握记录格式无效');
  if (record.kind === 'report' && (!['draft','confirmed'].includes(record.status) || !/^\d{4}-\d{2}-\d{2}$/.test(record.weekStart || '') || !record.numbers || typeof record.numbers !== 'object')) throw new Error('周报记录格式无效');
  if (record.kind === 'diagnosis' && (!record.session || !Array.isArray(record.session.answers) || record.session.answers.length > 100 || !Array.isArray(record.session.targets) || record.session.targets.length > 1000 || typeof record.sourceVersion !== 'string')) throw new Error('诊断记录格式无效');
  if (record.kind === 'diagnosis' && record.questionPoolVersion !== undefined && (typeof record.questionPoolVersion !== 'string' || !record.questionPoolVersion || record.questionPoolVersion.length > 100)) throw new Error('诊断选题版本无效');
  if (record.kind === 'diagnosis' && record.assistedQuestions !== undefined && (!Array.isArray(record.assistedQuestions) || record.assistedQuestions.length > 100 || new Set(record.assistedQuestions).size !== record.assistedQuestions.length || record.assistedQuestions.some(qid => typeof qid !== 'string' || !qid || qid.length > 100))) throw new Error('诊断求助记录格式无效');
  if(record.kind==='diagnosis'&&record.assistanceAt!==undefined&&(!record.assistanceAt||typeof record.assistanceAt!=='object'||Array.isArray(record.assistanceAt)||
    Object.entries(record.assistanceAt).some(([qid,at])=>!record.assistedQuestions?.includes(qid)||[].concat(at).some(value=>typeof value!=='string'||!Number.isFinite(Date.parse(value))))))throw new Error('诊断求助记录时间无效');
  if (record.kind === 'help' && (typeof record.questionKey !== 'string' || !record.questionKey)) throw new Error('求助记录格式无效');
  if (!['createdAt','updatedAt'].every(key=>typeof record[key]==='string'&&Number.isFinite(Date.parse(record[key])))) throw new Error('学习记录时间无效');
  const graph = record.kind === 'diagnosis' ? currentTaxonomy.graphForDiagnosisEvidence(record) : null;
  if (graph) {
    const s=record.session,t=currentTaxonomy;
    if (!s.targets.length || !['target','screen'].includes(s.mode) || !Number.isInteger(s.limit) || (record.selfStudy===true ? (s.limit!==1||s.targets.length!==1||s.mode!=='screen'||s.confirm!==1) : (s.limit<8||s.limit>30)) || !Number.isInteger(s.confirm) || s.confirm<1 || s.confirm>10 || typeof s.seed!=='string' || s.seed.length>100 || !Array.isArray(s.avoid) || s.avoid.some(id=>typeof id!=='string')) throw new Error('诊断参数格式无效');
    s.targets.forEach(t.getTopic);
    let rebuilt=t.engine.createSession(graph,s.targets,{mode:s.mode,limit:s.limit,confirm:s.confirm,seed:s.seed,avoid:s.avoid});
    const assistedQuestions = new Set(record.assistedQuestions);
    for (const qid of assistedQuestions) if (!t.engine.questionById(graph,qid)) throw new Error('诊断求助题目无效');
    for (const answer of s.answers) {
      const next=t.engine.nextItem(graph,rebuilt);
      const q=t.engine.questionById(graph,answer?.qid);
      if(!next || !q || next.topicId!==answer.id || q.id!==next.question.id || q.topicId!==answer.id || !['correct','wrong','skip'].includes(answer.result)) throw new Error('诊断作答或题目来源无效');
      if (answer.assisted !== undefined && (answer.assisted !== true || !assistedQuestions.has(q.id))) throw new Error('诊断作答的求助依据无效');
      rebuilt=t.engine.applyAnswer(graph,rebuilt,answer.id,answer.result,{text:text(answer.text,2000),prompt:q.prompt,pin:true,qid:q.id,assisted:answer.assisted});
    }
    for(const [index,entry] of (record.history||[]).entries()){
      if(!entry||entry.judgedBy===undefined&&entry.actorRole===undefined)continue;
      const answer=s.answers[index];
      if(!answer||entry.questionId!==answer.qid||entry.topicId!==answer.id||entry.result!==answer.result||
        !['parent','child'].includes(entry.actorRole)||!['machine','self','skip'].includes(entry.judgedBy)||!Number.isFinite(Date.parse(entry.at))||
        (entry.judgedBy==='skip')!==(answer.result==='skip')||(entry.judgedBy==='self')!==(Boolean(entry.manual)&&answer.result!=='skip')||
        (entry.judgedBy==='self'&&!answer.assisted)||Boolean(answer.assisted)!==Boolean(entry.assisted))throw new Error('诊断作答证据格式无效');
    }
    record.session=rebuilt;
  }
  return record;
}

function evidenceOf(taxonomy,session) {
  return Object.fromEntries(session.order.map(id=>{
    const source=session.status[id]?.src || (taxonomy.engine.isUnconfirmed(session,id)?'unconfirmed':
      session.attempts[id]?.some(attempt=>attempt.assisted)?'assisted':'untested');
    return [id,{state:taxonomy.engine.statusOf(session,id),source}];
  }));
}

class LearningWorkspace {
  constructor(root, taxonomy) { this.root = root; this.taxonomy = taxonomy; this.writeTail = Promise.resolve(); }
  serialize(task) { const current = this.writeTail.then(task, task); this.writeTail = current.catch(() => {}); return current; }
  student(id) { if (!UUID_PATTERN.test(id || '')) throw new Error('请选择有效学生'); return id; }
  file(id) { if (!UUID_PATTERN.test(id || '')) throw new Error('学习记录编号无效'); return path.join(this.root,id+'.json'); }
  async records() {
    await fs.mkdir(this.root,{recursive:true});
    const names = await fs.readdir(this.root);
    const records = [];
    for (const name of names.filter(name => name.endsWith('.json'))) {
      const record = validateLearningRecord(JSON.parse(await fs.readFile(path.join(this.root,name),'utf8')));
      if (name !== record.id+'.json') throw new Error('学习记录编号与文件不符');
      records.push(record);
    }
    return records;
  }
  async read(studentId,id) {
    this.student(studentId);
    const record = validateLearningRecord(JSON.parse(await fs.readFile(this.file(id),'utf8')));
    if (record.id !== id || record.studentId !== studentId) throw new Error('这份学习记录不属于当前学生');
    return record;
  }
  async write(record) {
    validateLearningRecord(record); record._revision=(record._revision||0)+1; await fs.mkdir(this.root,{recursive:true});
    const temporary = path.join(this.root,'.learning-'+randomUUID()+'.tmp');
    await fs.writeFile(temporary,JSON.stringify(record,null,2),{flag:'wx'});
    await fs.rename(temporary,this.file(record.id));
  }
  view(record) {
    if (record.kind !== 'diagnosis') throw new Error('请选择诊断记录');
    const t = this.taxonomy, graph = t.graphForDiagnosis(record), compatible = Boolean(graph);
    const current = compatible && record.status !== 'abandoned' ? t.engine.nextItem(graph,record.session) : null;
    const question = current ? { ...current.question, questionId:current.question.id, topicId:current.topicId, topicName:t.getTopic(current.topicId).name, attempt:current.attempt } : null;
    if (question) {
      const choices = shuffledChoices(record, question);
      if (choices) {
        question.choices = choices;
        question.hideChoiceKeys = true;
      }
      delete question.answer; delete question.explanation; delete question.verify; delete question.accept;
      if(record.assistedQuestions?.includes(question.questionId))question.assisted=true;
    }
    return {
      id:record.id,_revision:record._revision||1,studentId:record.studentId,label:record.label,status:record.status,origin:record.origin,
      sourceVersion:record.sourceVersion,questionPoolVersion:record.questionPoolVersion,createdAt:record.createdAt,updatedAt:record.updatedAt,
      selfStudy:record.selfStudy===true,targets:record.session.targets,mode:record.session.mode,limit:record.session.limit,
      asked:record.session.answers.length,canResume:compatible,finished:!current,
      question,feedback:record.feedback || null,history:record.history || [],evidence:compatible?evidenceOf(t,record.session):record.evidence||{},
      summary:compatible ? t.engine.summarize(graph,record.session) : record.summary
    };
  }
  async list(studentId) {
    this.student(studentId);
    return (await this.records()).filter(record => record.studentId === studentId && record.kind === 'diagnosis')
      .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(record=>this.view(record));
  }
  async get(studentId,id) { return this.view(await this.read(studentId,id)); }
  async markAssisted(studentId, id, questionId, revision, actor) {
    return this.serialize(async()=>{
      const record=await this.read(studentId,id),current=this.view(record).question;
      if(!current||current.questionId!==questionId||(!current.assisted&&(record._revision||1)!==revision)) {
        throw Object.assign(new Error('这道题已更新，请刷新后再向 AI 求助'),{status:409});
      }
      await this.recordAssistance(record,questionId,actor);
      return {...this.view(record),_snapshot:snapshotOf(record)};
    });
  }
  async recordAssistance(record, questionId, actor) {
    const now=new Date().toISOString();
    const exposure=actor?.role==='child'&&noteChildExposure(record,questionId,now);
    if(record.assistedQuestions?.includes(questionId)){if(!exposure)return;}
    else record.assistedQuestions=[...(record.assistedQuestions||[]),questionId];
    record.updatedAt=now;
    await this.write(record);
  }
  async startSelfStudy(studentId, input) {
    const t=this.taxonomy;
    if (input.topicIds?.length!==1) throw new Error('请选择一个小学数学知识点');
    const [topicId]=input.topicIds, topic=t.getTopic(topicId);
    if (topic.grade<1 || topic.grade>6) throw new Error('请选择小学数学知识点');
    const pool={selfStudy:true, selfStudyVersion:t.selfStudyVersion, sourceVersion:t.version, questionPoolVersion:t.questionPoolVersion};
    const graph=t.graphForDiagnosis(pool), questions=graph.bank[topicId]||[];
    if (!questions.length) throw new Error('这个知识点暂时没有可自练的已核验题目');
    const records=(await this.records()).filter(record=>record.studentId===studentId);
    const active=records.find(record=>record.kind==='diagnosis' && record.selfStudy && record.status==='active' &&
      record.session.targets[0]===topicId && t.graphForDiagnosis(record));
    if (active) return this.view(active);
    const lastSeen=lastSeenSelfStudyQuestions(records,questions,t.version);
    let avoid, assistedQuestions;
    if (input.retryId) {
      const prior=records.find(record=>record.id===input.retryId && record.selfStudy && record.status==='finished');
      const tried=prior?.session.answers.at(-1);
      if (!tried || tried.result==='correct' || !lastSeen.has(tried.qid)) throw new Error('请选择刚才需要再试的题');
      avoid=questions.filter(q=>q.id!==tried.qid).map(q=>q.id);
      assistedQuestions=[tried.qid];
    } else {
      const oldest=Math.min(...lastSeen.values());
      if(input.reviewDue===true && oldest>0) throw new Error('这个知识点的自练题你已经都做过了。可以选其他知识点。');
      avoid=[...lastSeen].filter(([,at])=>at>oldest).map(([id])=>id);
    }
    const now=new Date().toISOString();
    const session=t.engine.createSession(graph,[topicId],{limit:1,confirm:1,mode:'screen',seed:randomUUID(),avoid});
    const questionId=t.engine.nextItem(graph,session).question.id;
    const seenAt=lastSeen.get(questionId);
    if (seenAt && localDate(seenAt)===localDate(now)) assistedQuestions=[questionId];
    const record={schemaVersion:1,kind:'diagnosis',id:randomUUID(),studentId,...pool,label:topic.name,
      createdAt:now,updatedAt:now,status:'active',session,...(assistedQuestions?{assistedQuestions}:{})};
    await this.write(record);
    return this.view(record);
  }
  async start(studentId,input = {}) {
    this.student(studentId);
    return this.serialize(async()=>{
      if (input.selfStudy===true) return this.startSelfStudy(studentId,input);
      const t=this.taxonomy;
      const pool={sourceVersion:t.version,questionPoolVersion:t.questionPoolVersion};
      const graph=t.graphForDiagnosis(pool);
      let targets=input.topicIds;
      if (input.grade) targets=t.engine.gradeTargets(graph,String(input.grade),'math')?.ids;
      if (!Array.isArray(targets) || !targets.length || targets.length>1000) throw new Error('请先选择数学知识点或册次');
      targets.forEach(t.getTopic);
      const avoid=(await this.records()).filter(r=>r.kind==='diagnosis'&&r.studentId===studentId&&r.sourceVersion===t.version).flatMap(r=>r.session.answers.map(a=>a.qid));
      const session=t.engine.createSession(graph,targets,{limit:Math.max(8,Math.min(30,Number(input.limit)||8)),confirm:3,mode:input.grade || input.mode==='screen'?'screen':'target',seed:text(input.seed,100)||randomUUID(),avoid});
      const now=new Date().toISOString();
      const record={schemaVersion:1,kind:'diagnosis',id:randomUUID(),studentId,...pool,
        label:text(input.label,160)||targets.slice(0,3).map(id=>t.getTopic(id).name).join('、'),
        createdAt:now,updatedAt:now,status:'active',origin:input.origin||null,session};
      await this.write(record);return this.view(record);
    });
  }
  async answer(studentId,id,input={},actor={}) {
    return this.serialize(async()=>{
      const record=await this.read(studentId,id),t=this.taxonomy;
      const graph=t.graphForDiagnosis(record);
      if (!graph) throw new Error('知识库版本不兼容，本记录可查看但不能续答');
      const item=record.status==='active'?t.engine.nextItem(graph,record.session):null;
      if (!item || input.questionId!==item.question.id) throw new Error('题目已变化，请刷新后再提交');
      const response = text(input.text,2000);
      const selfStudy=record.selfStudy===true;
      if(selfStudy&&(input.selfVerdict||input.revealReference))throw Object.assign(new Error('请先自己提交答案'),{status:422});
      const override=['correct','wrong','skip'].includes(input.selfVerdict)?input.selfVerdict:null;
      let judged=t.engine.judgeQuestion(item.question,response);
      if((selfStudy||item.question.type==='numeric')&&onlineFormat(item.question)&&!override&&!input.revealReference){
        if(selfStudy&&item.question.type==='numeric'&&!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+|\d+\s*\/\s*[1-9]\d*)$/.test(response.normalize('NFKC')))throw Object.assign(new Error('请只填数字或分数，单位按题目要求'),{status:422});
        judged={verdict:checkAnswer(item.question,response).result};
      }
      if(selfStudy&&judged.verdict==='manual')throw new Error('这道题需要核对，请换一道练习');
      const choices=shuffledChoices(record,item.question);
      const reference=diagnosisReference(item.question,choices);
      if (input.revealReference===true || (judged.verdict==='manual'&&!override)) {
        await this.recordAssistance(record,item.question.id,actor);
        return { ...this.view(record),manualRequired:true,reference };
      }
      const result=override||judged.verdict;
      const manual=override==='correct'||override==='wrong';
      if(manual&&!record.assistedQuestions?.includes(item.question.id)&&actor?.role)record.assistedQuestions=[...(record.assistedQuestions||[]),item.question.id];
      const assisted=record.assistedQuestions?.includes(item.question.id);
      const at=new Date().toISOString();
      const provenance=['parent','child'].includes(actor?.role)?{actorRole:actor.role,judgedBy:override==='skip'?'skip':manual?'self':'machine',at}:{};
      record.session=t.engine.applyAnswer(graph,record.session,item.topicId,result,{text:text(input.text,2000),prompt:item.question.prompt,qid:item.question.id,pin:true,assisted});
      record.feedback={questionId:item.question.id,prompt:item.question.prompt,...reference,result,manual:Boolean(override),...(assisted?{assisted:true}:{})};
      record.history=[...(record.history||[]),{...record.feedback,...diagnosisChoiceResponse(response,choices),topicId:item.topicId,...provenance}];
      record.summary=t.engine.summarize(graph,record.session);
      record.evidence=evidenceOf(t,record.session);
      record.updatedAt=new Date().toISOString();
      if (!t.engine.nextItem(graph,record.session)) record.status='finished';
      await this.write(record);return this.view(record);
    });
  }
  async undo(studentId,id) {
    return this.serialize(async()=>{
      const record=await this.read(studentId,id),t=this.taxonomy;
      const graph=t.graphForDiagnosis(record);
      if(!graph)throw new Error('知识库版本不兼容');
      const s=record.session;
      record.session=t.engine.replay(graph,s.targets,s.answers.slice(0,-1),{mode:s.mode,limit:s.limit,confirm:s.confirm,seed:s.seed,avoid:s.avoid});
      const shown=s.answers.at(-1)?.qid;
      const feedback=record.history?.at(-1);
      if(shown&&feedback?.actorRole==='child')noteChildExposure(record,shown,feedback.at);
      if(shown&&!record.assistedQuestions?.includes(shown))record.assistedQuestions=[...(record.assistedQuestions||[]),shown];
      record.history=(record.history||[]).slice(0,-1);
      record.summary=t.engine.summarize(graph,record.session);record.evidence=evidenceOf(t,record.session);
      record.status='active';record.feedback=null;record.updatedAt=new Date().toISOString();
      await this.write(record);return this.view(record);
    });
  }
  async abandon(studentId,id) {
    return this.serialize(async()=>{const record=await this.read(studentId,id);record.status='abandoned';record.updatedAt=new Date().toISOString();await this.write(record);return this.view(record);});
  }
  async remove(studentId,id) {
    return this.serialize(async()=>{
      const record=await this.read(studentId,id);
      if(record.kind==='diagnosis')for(const help of await this.listHelp(studentId))if(help.diagnosisId===id){help.originDiagnosisId=id;help.diagnosisId=null;await this.write(help);}
      await fs.rm(this.file(id));return {removed:true};
    });
  }
  async practice(studentId,input={}) {
    this.student(studentId);
    let ids=input.topicIds,origin=input.origin||null,diagnosisTargets=[];
    if(input.diagnosisId){
      const record=await this.read(studentId,input.diagnosisId);
      const graph=this.taxonomy.graphForDiagnosis(record);
      if(!graph)throw new Error('诊断知识库版本不兼容');
      const summary=this.taxonomy.engine.summarize(graph,record.session);
      ids=[...new Set([...(summary.weak||[]),...(summary.shaky||[])].map(item=>typeof item==='string'?item:item.id))];
      if(!ids.length)ids=record.session.targets;
      origin=record.origin;
      diagnosisTargets=record.session.targets;
    }
    const prior=(await this.records()).filter(r=>r.studentId===studentId&&r.kind==='diagnosis').flatMap(r=>r.session.answers.map(a=>a.qid));
    const questions=this.taxonomy.selectPractice(ids,{count:Math.max(3,Math.min(10,Number(input.count)||5)),avoid:[...prior,...(input.avoid||[])],seed:input.seed||randomUUID()});
    for(const question of questions)question.selectionReason=diagnosisTargets.length?(diagnosisTargets.includes(question.topicId)?'针对本次目标知识点巩固':'前置基础：为理解「'+diagnosisTargets.slice(0,2).map(id=>this.taxonomy.getTopic(id).name).join('、')+'」补练'):'针对所选知识点练习';
    return {topic:ids.slice(0,3).map(id=>this.taxonomy.getTopic(id).name).join('、')+' · 短练',source:'cn-math-taxonomy 数学题库',sourceVersion:this.taxonomy.version,diagnosisId:input.diagnosisId||null,origin,questions};
  }
  async ofKind(studentId,kind) {this.student(studentId);return (await this.records()).filter(r=>r.studentId===studentId&&r.kind===kind);}
  async practiceFor(studentId,trainingId) {return (await this.ofKind(studentId,'practice')).find(r=>r.trainingId===trainingId)||null;}
  practiceReceipt(record,receipt) {
    const saved=receipt&&record?.receipts?.[receipt.id];
    if(!saved)return null;
    if(saved.digest!==receipt.digest)throw Object.assign(new Error('这次练习请求已用于其他内容，请重新打开练习'),{status:409});
    return {item:record.items[saved.questionKey],result:saved.result};
  }
  // One practice record per training: every online attempt, hint level and explanation.
  async recordPractice(studentId,trainingId,questionKey,update,receipt) {
    this.student(studentId);if(!UUID_PATTERN.test(trainingId||''))throw new Error('练习编号无效');
    return this.serialize(async()=>{
      const now=new Date().toISOString();
      const record=await this.practiceFor(studentId,trainingId)||{schemaVersion:1,kind:'practice',id:randomUUID(),studentId,trainingId,items:{},createdAt:now,updatedAt:now};
      const replay=this.practiceReceipt(record,receipt);
      if(replay)return {record,...replay};
      if(!record.items[questionKey]&&Object.keys(record.items).length>=60)throw new Error('本组练习题目过多');
      const item=record.items[questionKey]||{hintLevel:0,attempts:[]};
      const result=await update(item,now);
      if(item.attempts.length>30)throw Object.assign(new Error('这道题已经试了很多次，先休息一下，请家长一起看看'),{status:422});
      record.items[questionKey]=item;record.updatedAt=now;
      if(receipt)(record.receipts||={})[receipt.id]={questionKey,digest:receipt.digest,result};
      await this.write(record);return {record,item,result};
    });
  }
  async mastery(studentId) {return (await this.ofKind(studentId,'mastery'))[0]||null;}
  async setMastery(studentId,topicId,state,actor) {
    this.student(studentId);
    return this.serialize(async()=>{
      const now=new Date().toISOString();
      const record=await this.mastery(studentId)||{schemaVersion:1,kind:'mastery',id:randomUUID(),studentId,overrides:{},createdAt:now,updatedAt:now};
      if(state==='auto')delete record.overrides[topicId];
      else if(['mastered','learning'].includes(state))record.overrides[topicId]={state,at:now,by:text(actor?.username||actor?.role||'parent',80)};
      else throw new Error('掌握状态无效');
      record.updatedAt=now;await this.write(record);return record;
    });
  }
  async reports(studentId) {return (await this.ofKind(studentId,'report')).sort((a,b)=>b.weekStart.localeCompare(a.weekStart));}
  async saveReport(studentId,input) {
    this.student(studentId);
    return this.serialize(async()=>{
      const now=new Date().toISOString();
      const previous=(await this.ofKind(studentId,'report')).find(r=>r.weekStart===input.weekStart);
      if(previous?.status==='confirmed'){
        if(input.status==='confirmed'&&text(input.childMessage??previous.childMessage,300)===previous.childMessage)return previous;
        throw Object.assign(new Error('本周周报已确认'),{status:409});
      }
      if(input.expectedRevision!==undefined&&input.expectedRevision!==(previous?previous._revision||1:null))throw Object.assign(new Error('周报草稿已更新，请核对后再确认'),{status:409});
      const record={schemaVersion:1,kind:'report',id:previous?.id||randomUUID(),_revision:previous?._revision||0,studentId,weekStart:input.weekStart,status:input.status,numbers:input.numbers||previous?.numbers,
        narrative:text(input.narrative??previous?.narrative,1200),childMessage:text(input.childMessage??previous?.childMessage,300),citations:Array.isArray(input.citations)?input.citations.slice(0,20).map(String):previous?.citations||[],
        model:input.model||previous?.model||null,confirmedAt:input.status==='confirmed'?now:null,confirmedBy:input.status==='confirmed'?text(input.confirmedBy,80):null,createdAt:previous?.createdAt||now,updatedAt:now};
      await this.write(record);return record;
    });
  }
  async listHelp(studentId,questionKey) {this.student(studentId);return (await this.records()).filter(r=>r.studentId===studentId&&r.kind==='help'&&(!questionKey||r.questionKey===questionKey)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
  async saveHelp(studentId,input={}) {
    this.student(studentId);
    return this.serialize(async()=>{
      const questionKey=text(input.questionKey,160);if(!questionKey)throw new Error('请选择求助的题目');
      const previous=input.id?await this.read(studentId,input.id):null;
      if(previous&&previous.kind!=='help')throw new Error('求助记录类型无效');
      if(previous&&(previous.questionKey!==questionKey||(previous.diagnosisId||null)!==(input.diagnosisId||null)||(previous.trainingId||null)!==(input.trainingId||null)))throw new Error('不能把已有求助记录关联到另一次练习或诊断');
      if(input.diagnosisId){const diagnosis=await this.read(studentId,input.diagnosisId);if(diagnosis.kind!=='diagnosis')throw new Error('求助关联的诊断无效');}
      const now=new Date().toISOString();
      const record={schemaVersion:1,kind:'help',_revision:previous?._revision||0,id:previous?.id||randomUUID(),studentId,questionKey,questionPrompt:text(input.questionPrompt||previous?.questionPrompt,4000),diagnosisId:input.diagnosisId||previous?.diagnosisId||null,trainingId:input.trainingId||previous?.trainingId||null,originDiagnosisId:previous?.originDiagnosisId||null,createdAt:previous?.createdAt||now,updatedAt:now};
      for(const key of ['problem','prompt','advice','verification','explanation'])record[key]=text(input[key]);
      await this.write(record);return record;
    });
  }
}
module.exports={LearningWorkspace,validateLearningRecord};
