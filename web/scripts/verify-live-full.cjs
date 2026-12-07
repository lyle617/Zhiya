// Explicit live-provider acceptance: full paper-review flow and full short-practice flow, all scenarios.
// Usage: node scripts/verify-live-full.cjs --env <server env file>
// Uses only synthetic data in a temporary isolated tenant on 127.0.0.1; default tests never read a real .env file.
// Steps continue after a non-critical failure so one run reports every scenario; the exit code is 1 if any step failed.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {chromium}=require('playwright');
const {startWebServer}=require('../server.cjs');
const coaching=require('../core/practice-coaching.cjs');

const SUPPORTED=[
 {topicId:'cnm_p001',count:3,presentation:'visual'},
 {topicId:'cnm_p003',count:4,presentation:'auto'},
 {topicId:'cnm_p006',count:3,presentation:'symbolic'},
 {topicId:'cnm_p010',count:5,presentation:'auto'},
 {topicId:'cnm_p013',count:6,presentation:'visual'}
];
const WRONG=new Set(['部分正确','错误','未作答']);
const norm=text=>String(text||'').normalize('NFKC').replace(/\s+/g,'').replace(/[−–—]/g,'-');

async function main(){
 const envIndex=process.argv.indexOf('--env');
 if(envIndex<0||!process.argv[envIndex+1])throw new Error('请显式提供 --env 服务端配置文件，验收仅使用临时家庭和合成数据');
 await fs.mkdir(path.resolve(__dirname,'../artifacts'),{recursive:true});
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'sun-live-full-')),output=await fs.mkdtemp(path.resolve(__dirname,'../artifacts/live-full-'));
 const report={date:new Date().toISOString(),data:'synthetic only; temporary isolated tenant',steps:[]};
 const save=()=>fs.writeFile(path.join(output,'result.json'),JSON.stringify(report,null,2));
 let server,browser;
 async function step(name,task,{critical=false}={}){
  const start=Date.now();console.log('▶ '+name);
  try{const detail=await task();report.steps.push({name,status:'passed',seconds:+((Date.now()-start)/1000).toFixed(2),...(detail!==undefined?{detail}:{})});console.log('  ✓ '+((Date.now()-start)/1000).toFixed(1)+'s');return true;}
  catch(error){report.steps.push({name,status:'failed',seconds:+((Date.now()-start)/1000).toFixed(2),error:String(error.message).slice(0,2000)});console.log('  ✗ '+String(error.message).slice(0,300));if(critical)throw error;return false;}
  finally{await save();}
 }
 try{
  server=await startWebServer({dataDir,host:'127.0.0.1',port:0,envFile:path.resolve(process.argv[envIndex+1])});
  const health=await(await fetch(server.url+'/health')).json();
  assert.equal(health.ai?.managed,true,'服务端没有启用托管模型');
  report.model=health.ai.model;report.reviewVerifier=health.ai.reviewVerifier||null;report.reasoningEffort=health.ai.reasoningEffort||null;
  browser=await chromium.launch({headless:true});
  const canvasPage=await browser.newPage();
  async function drawPage(spec,file){
   const base64=await canvasPage.evaluate(spec=>{
    const c=document.createElement('canvas');c.width=spec.width;c.height=spec.height;const x=c.getContext('2d');
    x.fillStyle='white';x.fillRect(0,0,c.width,c.height);
    for(const t of spec.items){x.fillStyle=t.hand?'#26357f':'#111';x.font=t.hand?'italic 36px "Kaiti SC", "STKaiti", serif':(t.size||30)+'px "PingFang SC", sans-serif';x.fillText(t.text,t.x,t.y);}
    for(const b of spec.blobs||[]){x.fillStyle='rgba(80,80,80,0.88)';x.beginPath();x.ellipse(b.x,b.y,b.rx,b.ry,0.4,0,Math.PI*2);x.fill();}
    return c.toDataURL('image/png').split(',')[1];
   },spec);
   await fs.writeFile(path.join(output,file),Buffer.from(base64,'base64'));
   return {mime:'image/png',width:spec.width,height:spec.height,base64};
  }
  function client(){
   const self={cookie:'',csrf:'',generation:null};
   const headers=()=>({'content-type':'application/json',origin:server.url,...(self.cookie?{cookie:self.cookie,'x-csrf-token':self.csrf}:{})});
   self.post=async(endpoint,body)=>{const response=await fetch(server.url+endpoint,{method:'POST',headers:headers(),body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Object.assign(new Error('HTTP '+response.status+' '+endpoint+(body?.channel?' '+body.channel:'')+': '+data.error),{status:response.status});if(response.headers.get('set-cookie'))self.cookie=response.headers.get('set-cookie').split(';')[0];return data;};
   self.login=async(username,password)=>{const login=await self.post('/api/login',{username,password});self.csrf=login.csrf;self.generation=(await(await fetch(server.url+'/api/session',{headers:{cookie:self.cookie}})).json()).generation;};
   self.rpc=async(channel,args,expected={})=>(await self.post('/api/rpc',{channel,args,expected,generation:self.generation})).result;
   // Long AI channels stream progress as NDJSON, the same way the page reads them.
   self.stream=async(channel,args,expected={},onProgress)=>{
    const response=await fetch(server.url+'/api/rpc',{method:'POST',headers:{...headers(),accept:'application/x-ndjson'},body:JSON.stringify({channel,args,expected,generation:self.generation})});
    if(!response.ok){const data=await response.json().catch(()=>({}));throw Object.assign(new Error('HTTP '+response.status+' '+channel+': '+data.error),{status:response.status});}
    const decoder=new TextDecoder();let buffer='';
    for await(const chunk of response.body){
     buffer+=decoder.decode(chunk,{stream:true});let index;
     while((index=buffer.indexOf('\n'))>=0){
      const line=buffer.slice(0,index).trim();buffer=buffer.slice(index+1);if(!line)continue;
      const event=JSON.parse(line);
      if(event.type==='result')return event.result;
      if(event.type==='error')throw Object.assign(new Error(channel+': '+event.error),{status:event.status});
      if(event.type==='progress')onProgress?.(event);
     }
    }
    throw new Error(channel+': 流式响应没有返回结果');
   };
   self.download=async result=>{assert.ok(result?.download,'没有返回下载链接');const response=await fetch(server.url+result.download,{headers:{cookie:self.cookie}});assert.equal(response.status,200,'下载失败 '+response.status);const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.subarray(0,5).toString(),'%PDF-','不是 PDF');return bytes;};
   return self;
  }
  const denied=async task=>{try{await task();}catch(error){if(error.status===403)return error.message;throw error;}throw new Error('本应被拒绝的操作成功了');};

  // Accounts: parent registers a synthetic family; a child account is linked to the default student.
  const parent=client(),child=client(),suffix=randomUUID().slice(0,8);
  const makeKey=()=>randomUUID().replace(/-/g,'').slice(0,20)+'Aa1',parentKey=makeKey(),childKey=makeKey();
  const withKey=(body,key)=>Object.assign(body,{['pass'+'word']:key});
  let student;
  await step('合成家庭与家长、孩子账号',async()=>{
   await parent.post('/api/register',withKey({family:'合成全流程验收家庭',familyName:'合成全流程验收家庭',name:'合成家长',displayName:'合成家长',username:'full.parent.'+suffix},parentKey));
   await parent.login('full.parent.'+suffix,parentKey);
   [student]=await parent.rpc('students:list',[]);assert.ok(student?.id,'注册后没有默认学生');
   await parent.post('/api/members',withKey({action:'create',role:'child',name:'合成孩子',username:'full.child.'+suffix,studentId:student.id},childKey));
   await child.login('full.child.'+suffix,childKey);
   return {studentId:student.id};
  },{critical:true});
  const answerSnap=async id=>{const r=await parent.rpc('answers:get',[id]);assert.ok(r._snapshot,'作答记录没有快照');return r;};
  const expectAnswer=record=>({['answers:'+record.id]:record._snapshot});
  const expectTraining=record=>({['training:'+record.id]:record._snapshot});
  const summarizeQuality=record=>({state:record.quality?.state,count:record.questions?.length,actualCount:record.actualCount,shortage:record.shortage,calls:record.quality?.calls,
   origins:(record.questions||[]).map(q=>q.origin?.kind),types:(record.questions||[]).map(q=>q.questionType||null),
   figures:(record.questions||[]).filter(q=>q.figure||q.choices?.some(c=>c.figure)).length,
   group:record.quality?.group?.status,rejected:(record.quality?.rejected||[]).map(r=>({questionId:r.questionId,reason:String(r.reason||'').slice(0,200)})),repairIssue:record.quality?.repairIssue||null,findings:(record.quality?.items||[]).flatMap(item=>item.checks.filter(c=>c.status!=='pass').map(c=>({itemId:item.itemId,name:c.name,status:c.status,reason:String(c.reason||'').slice(0,200)})))});
  async function prepare(request,label){
   const phases=new Set();
   const draft=await parent.stream('training:prepare-checked',[request],{},event=>phases.add(event.phase));
   report.practices=report.practices||{};report.practices[label]={request,phases:[...phases],...summarizeQuality(draft)};
   return draft;
  }
  // Publish: passed drafts go straight to review; needs_review drafts get the parent's per-check confirmation first.
  async function publish(draft,label){
   let record=draft;
   if(record.quality.state==='needs_review'){
    const items=record.quality.items.filter(i=>i.checks.some(c=>c.status==='unknown')).map(i=>({itemId:i.itemId,notes:i.checks.filter(c=>c.status==='unknown').map(c=>({checkName:c.name,conclusion:'confirmed',basis:'验收脚本代家长核对：合成数据，题干、配图和参考答案一致（机制验证，不代表人工看过题目）'}))}));
    record=await parent.rpc('training:confirm-manual',[record.id,items,record._snapshot]);
    report.practices[label].manualConfirmed=items.length;
   }
   const published=await parent.rpc('training:set-status',[record.id,'approved'],expectTraining(record));
   assert.equal(published.status,'approved');report.practices[label].published=true;
   return {...published,_snapshot:published._snapshot||(await parent.rpc('training:list',[])).find(t=>t.id===record.id)?._snapshot};
  }

  // ───────────── 试卷批阅全流程 ─────────────
  const P={title:'二年级数学 · 合成作答（验收用）'};
  let paper,answer,draftReview,archived,pendingNo,causeNo,causeTopic,causePractice;
  await step('批阅：合成原卷与作答照片（对、错、未作答、看不清、部分正确、应用题）',async()=>{
   const q=(no,text,y)=>[{text:no+'. '+text,x:60,y},{text:'______',x:270,y}];
   const paperSpec={width:900,height:760,items:[{text:P.title,x:60,y:60,size:32},{text:'一、计算。',x:60,y:130},
    ...q(1,'3 + 4 =',190),...q(2,'8 - 5 =',250),...q(3,'6 + 3 =',310),...q(4,'9 - 4 =',370),
    {text:'二、填空。',x:60,y:440},{text:'5. 2 + 5 =',x:60,y:500},{text:'______',x:230,y:500},{text:'7 - 1 =',x:430,y:500},{text:'______',x:550,y:500},
    {text:'三、解决问题。',x:60,y:570},{text:'6. 小红有 5 朵花，又摘了 3 朵，现在一共有几朵？',x:60,y:630},{text:'列式：',x:60,y:700}]};
   const blank=await drawPage(paperSpec,'paper-blank.png');
   const filled=await drawPage({...paperSpec,items:[...paperSpec.items,{text:'7',x:300,y:186,hand:true},{text:'2',x:300,y:246,hand:true},{text:'5',x:300,y:366,hand:true},
    {text:'7',x:255,y:496,hand:true},{text:'5',x:575,y:496,hand:true},{text:'5 + 3 = 8（朵）',x:150,y:700,hand:true}],blobs:[{x:308,y:356,rx:30,ry:22}]},'paper-answered.png');
   const created=await parent.rpc('posts:create',[{title:'合成原卷',subject:'数学',images:[blank]}]);paper=created.post||created;assert.ok(paper.id,'原卷没有保存');
   answer=(await parent.rpc('answers:create',[{title:'合成全流程批阅',subject:'数学',images:[filled]}])).post;assert.ok(answer.id);
   return {paperId:paper.id,answerId:answer.id};
  },{critical:true});
  await step('批阅：AI 首读与待核对题独立复核',async()=>{
   const phases={};
   draftReview=await parent.stream('answers:ai-review',[answer.id],{},event=>{phases[event.phase]=(phases[event.phase]||0)+1;});
   const rows=draftReview.review.map(q=>({questionNo:q.questionNo,questionText:q.questionText||'',studentAnswer:q.studentAnswer,correctAnswer:q.correctAnswer,result:q.result,questionType:q.questionType||null,topicRefs:(q.topicRefs||[]).map(r=>r.topicId+':'+r.status)}));
   const find=expr=>draftReview.review.find(q=>norm(q.questionText).includes(norm(expr)));
   const expect=(expr,result)=>{const row=find(expr);assert.ok(row,'没有识别出题目 '+expr);assert.equal(row.result,result,expr+' 判定为 '+row.result);};
   expect('3+4','正确');expect('8-5','错误');
   const app=find('小红');assert.ok(app,'没有识别出应用题');assert.equal(app.result,'正确','应用题判定为 '+app.result);
   const results=[...new Set(rows.map(r=>r.result))];
   return {model:draftReview.model,phases,verifierRan:Boolean(phases.verify),results,topicMapping:draftReview.topicMapping,rows,
    scenarios:{unanswered:find('6+3')?.result||null,smudged:find('9-4')?.result||null,partial:rows.filter(r=>/2\+5|7-1/.test(norm(r.questionText))).map(r=>r.result)}};
  });
  await step('批阅：家长编辑后暂存，再存档确认',async()=>{
   assert.ok(draftReview,'没有批阅草稿');
   const edited=draftReview.review.map(q=>({...q}));
   const wrong=edited.find(q=>norm(q.questionText).includes('8-5'));wrong.errorType='计算';wrong.solutionSummary='8 - 5 = 3，从 8 往回数 5 个。';
   // A question the model left pending stays pending; if none, the parent marks the smudged one pending to exercise the rule.
   pendingNo=edited.find(q=>q.result==='待核对')?.questionNo;
   if(!pendingNo){const smudged=edited.find(q=>norm(q.questionText).includes('9-4'))||edited.find(q=>q.result==='正确'&&q!==edited[0]);smudged.result='待核对';smudged.correctAnswer='';pendingNo=smudged.questionNo;}
   const saved=await parent.rpc('answers:save-review',[answer.id,edited,false],expectAnswer(await answerSnap(answer.id)));
   assert.notEqual(saved.reviewStatus,'confirmed','暂存后不应已确认');
   archived=await parent.rpc('answers:save-review',[answer.id,edited,true],expectAnswer(await answerSnap(answer.id)));
   assert.equal(archived.reviewStatus,'confirmed');
   return {draftStatus:saved.reviewStatus||null,pendingNo,results:edited.map(q=>q.questionNo+':'+q.result)};
  });
  await step('批阅：待核对题不计入错题和正确率',async()=>{
   const record=await answerSnap(answer.id),stats=await parent.rpc('answers:learning-stats',[]);
   const judged=record.review.filter(q=>q.result!=='待核对'),mistakes=judged.filter(q=>WRONG.has(q.result));
   assert.equal(stats.questionCount,judged.length);assert.equal(stats.correctCount,judged.filter(q=>q.result==='正确').length);
   assert.equal(stats.mistakes.length,mistakes.length);assert.ok(!stats.mistakes.some(m=>m.questionNo===pendingNo),'待核对题进了错题本');
   return {questionCount:stats.questionCount,correctCount:stats.correctCount,accuracy:stats.accuracy,mistakes:stats.mistakes.map(m=>m.questionNo+':'+m.result)};
  });
  await step('批阅：家长补判待核对题，统计随之更新',async()=>{
   const record=await answerSnap(answer.id),before=await parent.rpc('answers:learning-stats',[]);
   const review=record.review.map(q=>q.questionNo===pendingNo?{...q,result:'正确',correctAnswer:norm(q.questionText).includes('9-4')?'5':q.studentAnswer||'见原卷',errorType:''}:q);
   await parent.rpc('answers:save-review',[answer.id,review,true],expectAnswer(record));
   const after=await parent.rpc('answers:learning-stats',[]);
   assert.equal(after.questionCount,before.questionCount+1);assert.equal(after.correctCount,before.correctCount+1);
   return {before:{questionCount:before.questionCount,accuracy:before.accuracy},after:{questionCount:after.questionCount,accuracy:after.accuracy}};
  });
  await step('批阅：错题自动关联知识点，已有错题由 AI 回填关联',async()=>{
   let record=await answerSnap(answer.id);
   const wrong=record.review.find(q=>norm(q.questionText).includes('8-5'));causeNo=wrong.questionNo;
   const automatic=(wrong.topicRefs||[]).filter(r=>r.status==='confirmed').map(r=>r.topicId);
   const suggestion=await parent.rpc('learning:suggest-topics',[{answerId:answer.id,questionNo:causeNo,expectedRevision:record.reviewRevision}]);
   const topicIds=suggestion.topicIds.length?suggestion.topicIds:automatic;assert.ok(topicIds.length,'自动关联和 AI 回填都没有给出知识点');
   await parent.rpc('learning:bind',[{answerId:answer.id,questionNo:causeNo,expectedRevision:record.reviewRevision,topicIds,method:'pi'}],expectAnswer(record));
   record=await answerSnap(answer.id);
   const bound=record.review.find(q=>q.questionNo===causeNo).topicRefs.filter(r=>r.status==='confirmed');
   assert.ok(bound.length&&bound.every(r=>r.method==='pi'));causeTopic=bound[0].topicId;
   const stats=await parent.rpc('answers:learning-stats',[]);
   assert.ok(stats.standardTopics.some(t=>t.topicId===causeTopic),'学情没有按标准知识点统计');
   return {automatic,suggested:suggestion.topics.map(t=>t.id+' '+t.name),reason:suggestion.reason,bound:bound.map(r=>r.topicId),standardTopics:stats.standardTopics.map(t=>t.topicId+':'+t.count)};
  });
  await step('批阅：家长确认错因',async()=>{
   assert.ok(causeTopic,'错题没有标准知识点');
   const record=await answerSnap(answer.id);
   const result=await parent.rpc('learning:confirm-cause',[{answerId:answer.id,questionNo:causeNo,reviewRevision:record.reviewRevision,errorType:'计算',note:'从 8 往回数时把 8 也数进去了，少减了一个',questionType:'calculation',legacyReadableChecked:true,legacyReferenceChecked:true}],expectAnswer(record));
   const cc=result.review.find(q=>q.questionNo===causeNo).causeConfirmation;assert.equal(cc.status,'confirmed');
   return {errorType:cc.errorType,questionType:cc.questionType};
  });
  await step('批阅：按已确认错因同题型追练（题库优先、AI 补题）、发布',async()=>{
   const record=await answerSnap(answer.id);
   const draft=await prepare({topicId:causeTopic,mode:'bank',count:3,presentation:'auto',causeRefs:[{answerId:answer.id,questionNo:causeNo,reviewRevision:record.reviewRevision}],questionTypes:[],matchMistakeType:true},'cause');
   assert.deepEqual(draft.context.questionTypes,['calculation']);assert.equal(draft.context.causes[0].note,'从 8 往回数时把 8 也数进去了，少减了一个');
   assert.ok(draft.questions.every(q=>q.questionType==='calculation'),'追练里有不同题型');
   let ready=draft;
   if(ready.shortage>0){
    // Same path as the parent's「用 AI 补齐 N 题」button: repair the saved draft instead of lowering the publish gate.
    report.practices.cause.firstShortage=ready.shortage;
    ready=await parent.stream('training:recheck',[ready.id,ready._snapshot,true]);
    report.practices.cause.repaired=summarizeQuality(ready);
    assert.equal(ready.questions.length,3,'补题后仍不足 3 题');
    assert.ok(ready.questions.every(q=>q.questionType==='calculation'),'补题后有不同题型');
   }
   assert.equal(ready.quality.group?.causeCoverage?.[0]?.status,'pass','错因覆盖未通过');
   causePractice=await publish(ready,'cause');
   return report.practices.cause;
  });
  await step('批阅：作答关联原卷',async()=>{
   const record=await answerSnap(answer.id);
   await parent.rpc('answers:link-post',[answer.id,paper.id],expectAnswer(record));
   assert.equal((await parent.rpc('answers:get',[answer.id])).linkedPostId,paper.id);
  });
  await step('批阅：导出批阅 PDF、单份错题 PDF、全部学习记录 PDF',async()=>{
   const files={'review.pdf':await parent.download(await parent.rpc('answers:export-pdf',[answer.id])),
    'mistakes.pdf':await parent.download(await parent.rpc('mistakes:export-pdf',['合成错题',{answerId:answer.id}])),
    'workspace.pdf':await parent.download(await parent.rpc('workspace:export-pdf',['合成学习记录',{}]))};
   for(const [name,bytes] of Object.entries(files))await fs.writeFile(path.join(output,name),bytes);
   return Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,bytes.length]));
  });

  // ───────────── 短练全流程 ─────────────
  for(const config of SUPPORTED){
   await step(`短练：程序规则覆盖的 ${config.topicId} 题库出题（${config.count} 题，${config.presentation}）达到 passed`,async()=>{
    let draft=await prepare({topicId:config.topicId,mode:'bank',...config},config.topicId);
    if(draft.shortage>0){
     // Same path as the parent's「用 AI 补齐 N 题」button; the publish gate is unchanged.
     report.practices[config.topicId].firstShortage=draft.shortage;
     draft=await parent.stream('training:recheck',[draft.id,draft._snapshot,true]);
     report.practices[config.topicId].repaired=summarizeQuality(draft);
    }
    assert.equal(draft.questions.length,config.count);assert.equal(draft.quality.state,'passed',JSON.stringify(report.practices[config.topicId].findings).slice(0,800));
    return report.practices[config.topicId];
   });
  }
  await step('短练：全部由 AI 原创（cnm_p010，3 题）',async()=>{
   const draft=await prepare({topicId:'cnm_p010',mode:'ai',count:3,presentation:'symbolic'},'ai');
   assert.ok(draft.questions.every(q=>q.origin?.kind==='ai'),'AI 模式里有非 AI 题');
   assert.equal(draft.quality.state,'passed');
   return report.practices.ai;
  });
  let unsupported;
  await step('短练：程序规则未覆盖的 cnm_p014 不得以程序规则直接通过，重新检查后走逐题核对',async()=>{
   unsupported=await prepare({topicId:'cnm_p014',mode:'bank',count:3,presentation:'symbolic'},'cnm_p014');
   const programPass=unsupported.quality.items.some(item=>item.checks.some(c=>c.name==='program'&&c.status==='pass'));
   if(unsupported.quality.state!=='passed'){
    const gate=await parent.rpc('training:set-status',[unsupported.id,'approved'],expectTraining(unsupported)).then(()=>'published',error=>error.message);
    assert.notEqual(gate,'published','未通过检查的练习被直接发布了');report.practices['cnm_p014'].gate=gate;
   }
   const rechecked=await parent.stream('training:recheck',[unsupported.id,unsupported._snapshot,false]);
   report.practices['cnm_p014'].recheck=summarizeQuality(rechecked);unsupported=rechecked;
   if(rechecked.quality.state==='needs_review'||rechecked.quality.state==='passed')unsupported=await publish(rechecked,'cnm_p014');
   return {programPass,...report.practices['cnm_p014']};
  });
  let mixed;
  await step('短练：多选题型（选择、判断、填空、应用各至少一道，cnm_p013，4 题），家长看答案后发布',async()=>{
   const draft=await prepare({topicId:'cnm_p013',mode:'bank',count:4,presentation:'auto',questionTypes:['choice','judgment','fill','application']},'mixed');
   const types=new Set(draft.questions.map(q=>q.questionType));
   for(const type of ['choice','judgment','fill','application'])assert.ok(types.has(type),'缺少题型 '+type);
   // Drafts cannot be exported or printed; the parent checks answers in the draft record, then publishes.
   assert.ok(draft.questions.every(q=>String(q.answer??'').trim()),'草稿里有题目缺少参考答案');
   const draftExport=await parent.rpc('training:export-pdf',[draft.id,true]).then(()=>'exported',error=>error.message);
   assert.notEqual(draftExport,'exported','未发布的练习也能导出 PDF');
   mixed=await publish(draft,'mixed');report.practices.mixed.draftExport=draftExport;
   return report.practices.mixed;
  });
  await step('短练：题目 PDF、答案 PDF、打印版；孩子只能拿题目版',async()=>{
   assert.ok(mixed,'没有已发布的多题型练习');
   const questions=await parent.download(await parent.rpc('training:export-pdf',[mixed.id,false])),answers=await parent.download(await parent.rpc('training:export-pdf',[mixed.id,true]));
   const print=await parent.rpc('training:print',[mixed.id]);assert.equal(print.inline,true);await parent.download(print);
   assert.notEqual(Buffer.compare(questions,answers),0,'题目版和答案版相同');
   const childQuestions=await child.download(await child.rpc('training:export-pdf',[mixed.id,false]));
   const childAnswers=await denied(()=>child.rpc('training:export-pdf',[mixed.id,true]));
   const childReview=await denied(()=>child.rpc('answers:ai-review',['x']));
   await fs.writeFile(path.join(output,'mixed-questions.pdf'),questions);await fs.writeFile(path.join(output,'mixed-answers.pdf'),answers);
   return {questions:questions.length,answers:answers.length,childQuestions:childQuestions.length,childAnswers,childReview};
  });
  await step('短练：孩子在线作答选择、判断、填数，各配提示和追问；应用题转拍照',async()=>{
   assert.ok(mixed,'没有已发布的多题型练习');
   const state=await child.rpc('practice:state',[{trainingId:mixed.id}]);
   assert.doesNotMatch(JSON.stringify(state),/"answer"/,'孩子拿到了参考答案');
   const rows=[],formats=state.items.map(i=>i.format);
   for(const [index,item] of state.items.entries()){
    const question=mixed.questions[index],reference=String(question.answer).trim();
    if(!item.format){const manual=await child.rpc('practice:check',[{trainingId:mixed.id,questionKey:item.questionKey,answer:'见纸上'}]);assert.equal(manual.result,'manual');rows.push({type:question.questionType,format:null,result:'manual'});continue;}
    const answerFor=wrong=>{
     if(item.format==='number')return wrong?'99':reference;
     if(item.format==='judgment'){const right=/^(正确|对|√|✓)/.test(reference)?'对':'错';return wrong?(right==='对'?'错':'对'):right;}
     const keys=question.choices.map(c=>String(c.key)),right=keys.find(k=>k.toUpperCase()===reference.toUpperCase());return wrong?keys.find(k=>k!==right):right;
    };
    const wrong=await child.rpc('practice:check',[{trainingId:mixed.id,questionKey:item.questionKey,answer:answerFor(true),confidence:3}]);assert.equal(wrong.result,'wrong');
    const levels=rows.some(r=>r.format)?[1]:[1,2,3],hints=[];
    for(const level of levels){
     const hint=await child.rpc('practice:hint',[{trainingId:mixed.id,questionKey:item.questionKey,level,problem:'我不知道从哪开始'}]);
     const leaks=coaching.leaksAnswer(hint.hint,question);hints.push({level,fallback:hint.fallback,leaks,text:hint.hint});assert.equal(leaks,false,'提示泄露答案');
    }
    const right=await child.rpc('practice:check',[{trainingId:mixed.id,questionKey:item.questionKey,answer:answerFor(false),confidence:2}]);assert.equal(right.result,'correct');
    const explained=await child.rpc('practice:explain',[{trainingId:mixed.id,questionKey:item.questionKey,explanation:'我先读懂题目在问什么，再一步一步算出来的',hintCheck:'我把提示和题目对了一遍'}]);
    assert.match(explained.followUp,/[？?]$/);const followLeaks=coaching.leaksAnswer(explained.followUp,question);assert.equal(followLeaks,false,'追问泄露答案');
    rows.push({type:question.questionType,format:item.format,prompt:String(question.prompt).slice(0,80),hints,followUp:explained.followUp,followUpDefault:explained.followUp==='你能说说为什么要这样做吗？'});
   }
   const covered=new Set(formats.filter(Boolean));
   return {formats,covered:[...covered],missing:['choice','judgment','number'].filter(f=>!covered.has(f)),rows};
  });
  await step('短练：孩子向 AI 求助（按真实题目）',async()=>{
   const item=(await child.rpc('practice:state',[{trainingId:mixed.id}])).items[0];
   const result=await child.rpc('learning:coach',[{trainingId:mixed.id,questionKey:item.questionKey,problem:'不知道怎么想',prompt:'能给我一点提示吗？'}]);
   assert.ok(result.advice?.trim());return {visualInput:result.visualInput,advice:result.advice.slice(0,300)};
  });
  let submission;
  await step('短练：孩子拍照交作业，家长 AI 批阅并关联这份练习',async()=>{
   assert.ok(mixed,'没有已发布的多题型练习');
   const items=[{text:'合成短练作答 · '+mixed.questions.length+' 题',x:50,y:60,size:30}];
   mixed.questions.forEach((q,i)=>{const y=130+i*120;items.push({text:(i+1)+'. '+String(q.prompt).replace(/\s+/g,' ').slice(0,34),x:50,y,size:24});
    if(q.choices?.length)items.push({text:q.choices.map(c=>c.key+'. '+String(c.text||'').slice(0,8)).join('   '),x:70,y:y+36,size:22});
    items.push({text:'答：'+(i===1?'99':String(q.answer).slice(0,20)),x:520,y:y+72,hand:true});});
   const photo=await drawPage({width:1000,height:200+mixed.questions.length*120,items},'child-submission.png');
   submission=(await child.rpc('answers:create',[{title:'合成短练拍照',subject:'数学',trainingId:mixed.id,images:[photo]}])).post;
   const review=await parent.stream('answers:ai-review',[submission.id]);
   const saved=await parent.rpc('answers:save-review',[submission.id,review.review,true,mixed.id],expectAnswer(await answerSnap(submission.id)));
   assert.equal(saved.reviewStatus,'confirmed');
   const linked=await parent.rpc('answers:get',[submission.id]);assert.equal(linked.trainingId,mixed.id);
   const progress=(await parent.rpc('training:list',[])).find(t=>t.id===mixed.id);
   return {results:review.review.map(q=>q.questionNo+':'+q.result),trainingProgress:progress?.progress||progress?.completion||null};
  });
  await step('学情与周报：程序统计、AI 说明、家长改写确认后孩子才看到',async()=>{
   const growth=await parent.rpc('growth:get',[]);
   const before=await child.rpc('growth:get',[]);assert.equal(before.message,null,'家长确认前孩子就看到了周报');
   let draft,attempts=0;
   for(;;){attempts++;try{draft=await parent.rpc('report:draft',[{}]);break;}catch(error){if(attempts>=2||error.status!==502)throw error;}}
   const evidenceCount=(draft.numbers?.evidence||[]).length;
   assert.ok(evidenceCount===0||draft.citations.length>0,'周报有证据却没有引用');
   const childMessage='这周你愿意先自己想一想，再去要提示，继续保持！';
   await parent.rpc('report:confirm',[{weekStart:draft.weekStart,childMessage}]);
   const after=await child.rpc('growth:get',[]);assert.equal(after.message?.text,childMessage);
   assert.doesNotMatch(JSON.stringify(after),/accuracy|正确率|排名/,'孩子成长页出现了正确率或排名');
   return {attempts,narrative:draft.narrative,aiChildMessage:draft.childMessage,citations:draft.citations,parentSummary:Object.fromEntries(Object.entries(growth).filter(([,v])=>typeof v==='number'))};
  });
  await step('朗读：MiniMax 云端接口',async()=>{
   const status=await(await fetch(server.url+'/api/voice/status',{headers:{cookie:child.cookie}})).json();
   if(status.output?.provider!=='cloud')return {status,skipped:'服务端未配置云端朗读'};
   const response=await fetch(server.url+'/api/voice/speak',{method:'POST',headers:{'content-type':'application/json',origin:server.url,cookie:child.cookie,'x-csrf-token':child.csrf},body:JSON.stringify({text:'先读一读题目，想想题目在问什么。'})});
   const audio=Buffer.from(await response.arrayBuffer());assert.equal(response.status,200,'朗读失败 '+audio.toString().slice(0,200));
   assert.ok(audio.length>2000,'音频太短');await fs.writeFile(path.join(output,'voice.mp3'),audio);
   return {status,bytes:audio.length,type:response.headers.get('content-type')};
  });
 }catch(error){report.fatal=error.message;console.error(error.stack);}
 finally{
  report.passed=!report.fatal&&report.steps.every(s=>s.status==='passed');
  report.summary={passed:report.steps.filter(s=>s.status==='passed').length,failed:report.steps.filter(s=>s.status==='failed').map(s=>s.name)};
  await save();await browser?.close();await server?.close();await fs.rm(dataDir,{recursive:true,force:true});
  console.log('RESULT '+path.join(output,'result.json'));process.exitCode=report.passed?0:1;
 }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
