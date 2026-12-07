const fs=require('node:fs/promises');
const {scopedStore}=require('./student-workspace.cjs');
const {completeWithPi}=require('./pi-runtime.cjs');const {UUID_PATTERN}=require('./training-store.cjs');
const taxonomy=require('./taxonomy.cjs');
const {shuffledChoices}=require('./diagnosis-choice-view.cjs');
const {choiceLabel}=require('../public/shared/knowledge-render.js');
const coaching=require('./practice-coaching.cjs');
const {nextSelfStudyReview}=require('./self-study-history.cjs');
const {trainingProgress}=require('./training-progress.cjs');
const {target:feedbackTarget,forChild:childAnswer}=require('./question-feedback.cjs');
const {normalizeReview,parseJsonObject}=require('./ai-review-service.cjs');
const {snapshotOf}=require('./record-snapshot.cjs');
const PRACTICE_ACTIONS=new Set(['practice:skip','practice:check','practice:hint','practice:explain']);
const PRACTICE_CHANNELS=new Set([...PRACTICE_ACTIONS,'practice:state','growth:get','mastery:set','report:draft','report:confirm']);

function coachingPrompt(question, problem, message) {
 const topic=taxonomy.graph.byId[question.topicId];
 const grade=topic?.grade;
 let approach='用清楚的短句，按这道题的难度给一个小提示。';
 if(grade>=1&&grade<=2) approach='用一两句孩子读得懂的短话。结合本题选一个动作，例如指一指、摆一摆或画一画。';
 if(grade>=3&&grade<=4) approach='请孩子找数量之间的关系，选画图、列表或估算中的一种试一步。';
 if(grade>=5&&grade<=6) approach='从孩子已想到的步骤出发，用一个问题帮助说明理由或选择验算方法。';
 const choices=(question.choices||[]).map((choice,index)=>({
  key:choiceLabel(question,index),
  ...(!question.hideChoiceText?{text:choice.text}:{})
 }));
 return [
  '你是陪孩子学数学的 AI。只回应当前题目和孩子的卡点。'+approach,
  '孩子问读题就用自己的话说要找什么；问第一步就只给一步；要检查就给一个由孩子自己做的检查。看不清或条件不足时指出具体缺少什么，可以请家长核对。',
  '最后留一个孩子能回答的小问题。不要说出最终答案、正确选项的字母或位置，也不要说出完整算式解法，不评价是否掌握。下面是学习资料和孩子的原话。',
  topic?`本题知识点：${grade}年级 · ${topic.name}。学习目标：${topic.mastery_criteria.join('；')}`:'',
  '题目：'+question.prompt,'选项：'+JSON.stringify(choices),'我的卡点：'+problem,'我的问题：'+message
 ].filter(Boolean).join('\n');
}
function createWorkspaceOperations({handlers,posts,answers,trainings,learning,students,studentId,credentials,renderPdf,rasterizeFigure,findTextbookPages,findPreparedTextbookPages,curriculum,generateFollowUp,automationSettings=()=>({}),backup,restore,commitAssistance=task=>task()}){
 const scopedPosts=scopedStore(posts,studentId),scopedAnswers=scopedStore(answers,studentId),scopedTrainings=scopedStore(trainings,studentId,'training');
 const practiceInFlight=new Map();
 const checkChildRecord=(record,context,kind)=>{if(context.role==='child'&&(kind==='answer'?record.reviewStatus!=='confirmed':record.status!=='approved'))throw Object.assign(new Error('这份资料还需家长确认后才能查看'),{status:403});return record;};
 const requireParent=context=>{if(context.role!=='parent')throw Object.assign(new Error('只有家长可以执行这个操作'),{status:403});};
 function childDiagnosis(record){
  if(!record?.origin?.sourceSnapshot)return record;
  const {answerId,questionNo,reviewRevision,sourceSnapshot:{title,questionText,pageCount}}=record.origin;
  return {...record,origin:{answerId,questionNo,reviewRevision,sourceSnapshot:{title,questionText,pageCount}}};
 }
 async function questionContent(question,text){
  const figures=[...(question.figure?[{label:'题干配图',svg:question.figure}]:[]),...(question.choices||[]).flatMap((choice,index)=>choice.figure?[{label:`选项 ${choiceLabel(question,index)} 配图`,svg:choice.figure}]:[])];
  if(!figures.length)return text;
  if(!rasterizeFigure)throw new Error('配图尚未完成视觉处理，请稍后重试');
  const content=[{type:'text',text}];
  for(const figure of figures){const image=await rasterizeFigure(figure.svg);content.push({type:'text',text:figure.label},{type:'image',data:image.base64,mimeType:image.mime||'image/png'});}
  return content;
 }
 async function practiceQuestion(input,context){
  const record=checkChildRecord(await scopedTrainings.get(input?.trainingId),context,'training');
  const index=record.questions.findIndex((q,i)=>coaching.questionKeyOf(record,q,i)===input.questionKey);
  if(index<0)throw Object.assign(new Error('题目已变化，请刷新后再试'),{status:409});
  return {record,question:record.questions[index],key:input.questionKey};
 }
 const itemView=item=>item?{hintLevel:item.hintLevel,attempts:item.attempts.map(a=>({result:a.result,at:a.at,hintLevel:a.hintLevel,confidence:a.confidence??null})),solved:item.attempts.some(a=>a.result==='correct'),skipped:Boolean(item.skipped),hints:(item.hints||[]).map(h=>({level:h.level,text:h.text,...(h.textbookRef?{bookTitle:h.textbookRef.title,pdfPage:h.textbookRef.pdfPage}:{})})),explanation:item.explanation||'',followUp:item.followUp||'',hintCheck:item.hintCheck||''}:{hintLevel:0,attempts:[],solved:false,skipped:false,hints:[],explanation:'',followUp:'',hintCheck:''};
 const practiceResult=({item,result,preview=false})=>({...result,preview,...itemView(item)});
 async function relatedMethod(question,training){
  const topic=taxonomy.graph.byId[question.topicId];
  if(!topic||!findTextbookPages)return null;
  for(const material of training?.context?.materials||[]){
   if(material.kind!=='textbook'||material.library!=='textbooks')continue;
   const matches=await findTextbookPages({bookId:material.bookId,pdfPage:material.pdfPage,subject:'数学',grade:topic.grade,term:topic.semester,kind:'textbook',limit:1});
   const method=coaching.hintMaterial(question,matches);
   if(method)return method;
  }
  const edition=(await curriculum?.())?.edition;
  const prepared=await findPreparedTextbookPages?.(topic.id,edition);
  const preparedMethod=coaching.hintMaterial(question,(prepared||[]).filter(page=>page.kind==='textbook').slice(0,25));
  if(preparedMethod)return preparedMethod;
  const pages=await findTextbookPages({topic:topic.id,subject:'数学',kind:'textbook',grade:topic.grade,term:topic.semester,edition,limit:25});
  return coaching.hintMaterial(question,pages);
 }
 // Only the child's own attempts are stored; a parent trying a question is a preview.
 async function persistPractice(context,record,key,question,update,receipt){
  if(context.role!=='child')return {preview:true,item:null,result:await update({hintLevel:0,attempts:[]},new Date().toISOString())};
  return commitAssistance(async()=>{
   if(context.signal?.aborted)throw Object.assign(new Error('操作已取消'),{status:409});
   await context.guard?.();
   if(receipt){
    const current=await practiceQuestion({trainingId:record.id,questionKey:key},context);
    if(snapshotOf(current.question)!==receipt.questionVersion)throw Object.assign(new Error('题目已变化，请刷新后再试'),{status:409});
   }
   const saved=await learning.recordPractice(studentId(),record.id,key,async(item,now)=>{item.topicId=question.topicId||item.topicId||null;item.prompt=String(question.prompt||'').slice(0,200);return update(item,now);},receipt);
   return {preview:false,item:saved.item,result:saved.result};
  });
 }
 async function runPracticeAction(channel,input,context){
  const resource=await practiceQuestion(input,context);
  if(context.role!=='child'||input.operationId===undefined)return practiceAction(channel,input,context,resource);
  if(typeof input.operationId!=='string'||!UUID_PATTERN.test(input.operationId))throw Object.assign(new Error('练习操作编号无效'),{status:422});
  const {record,question,key}=resource,questionVersion=snapshotOf(question);
  if(input.questionVersion!==undefined&&input.questionVersion!==questionVersion)throw Object.assign(new Error('题目已变化，请刷新后再试'),{status:409});
  const fields=channel==='practice:check'?{answer:input.answer,confidence:input.confidence}:channel==='practice:hint'?{level:input.level,problem:input.problem}:channel==='practice:explain'?{explanation:input.explanation,hintCheck:input.hintCheck}:{};
  const receipt={id:input.operationId,questionVersion,digest:snapshotOf({channel,key,questionVersion,...fields})};
  const saved=await learning.practiceFor(studentId(),record.id);
  await context.guard?.();
  const replay=learning.practiceReceipt(saved,receipt);
  if(replay)return practiceResult(replay);
  const flightKey=[studentId(),record.id,receipt.id].join(':');
  const existing=practiceInFlight.get(flightKey);
  if(existing&&existing.digest!==receipt.digest)throw Object.assign(new Error('这次练习请求已用于其他内容，请重新打开练习'),{status:409});
  if(existing){const result=await existing.result;await context.guard?.();return result;}
  const result=practiceAction(channel,input,context,resource,receipt,saved);
  practiceInFlight.set(flightKey,{digest:receipt.digest,result});
  try{return await result;}finally{practiceInFlight.delete(flightKey);}
 }
 async function growthData(forChild=false){
  const learner=studentId();
  const [records,trainingList,answerList]=await Promise.all([learning.records(),scopedTrainings.list(),scopedAnswers.listPosts()]);
  const mine=records.filter(record=>record.studentId===learner);
  const answerRecords=await Promise.all(answerList.filter(r=>r.reviewStatus==='confirmed').map(r=>scopedAnswers.getPost(r.id)));
  const growth=coaching.deriveGrowth({practiceRecords:mine.filter(r=>r.kind==='practice'),diagnosisRecords:mine.filter(r=>r.kind==='diagnosis'),
   trainings:trainingList,answers:[...answerRecords,...answerList.filter(r=>r.reviewStatus!=='confirmed')],mastery:mine.find(r=>r.kind==='mastery')});
  if(forChild)growth.nextSelfStudyReview=nextSelfStudyReview(growth.reviewDue,mine,taxonomy);
  return growth;
 }
 async function practiceAction(channel,input,context,{record,question,key},receipt,savedRecord){
  const save=async update=>practiceResult(await persistPractice(context,record,key,question,update,receipt));
  if(channel==='practice:skip'){
   if(!coaching.onlineFormat(question))throw Object.assign(new Error('纸上题请在写好后拍照'),{status:422});
   return save(item=>{
    if(!item.attempts.some(attempt=>attempt.result==='correct'))item.skipped=true;
    return {};
   });
  }
  if(channel==='practice:check'){
   const verdict=coaching.checkAnswer(question,input.answer);
   if(verdict.result==='manual')return {result:'manual',message:'这道题请写在纸上，拍照交给家长看。'};
   const confidence=[1,2,3].includes(input.confidence)?input.confidence:null;
   return save((item,now)=>{
    if(item.attempts.some(a=>a.result==='correct'))throw Object.assign(new Error('这道题已经做对了，去做下一题吧'),{status:409});
    delete item.skipped;
    item.attempts.push({result:verdict.result,at:now,hintLevel:item.hintLevel,confidence,answer:String(input.answer).trim().slice(0,100)});
    const message=verdict.result==='correct'?(item.hintLevel?'做对了！这次用了提示，下次试试自己做。':'做对了！你是自己想出来的。'):verdict.unitMismatch?'数对了，再看看单位。':item.attempts.length>=3?'没关系，这道题可以先放一放，等会儿和家长一起看。':'还不对，再读一遍题，或者要一个提示。';
    return {result:verdict.result,format:verdict.format,message};
   });
  }
  if(channel==='practice:hint'){
   const saved=context.role==='child'?(savedRecord===undefined?await learning.practiceFor(studentId(),record.id):savedRecord):null;
   const current=saved?.items[key];
   if(current?.attempts.some(a=>a.result==='correct'))throw Object.assign(new Error('这道题已经做对了'),{status:409});
   if(current?.hintLevel>=3)throw Object.assign(new Error('三个提示都看过了，可以再试一次或先做下一题'),{status:409});
   const level=Math.min(3,Math.max(1,Number.isInteger(input.level)?input.level:0,(current?.hintLevel||0)+1));
   const problem=String(input.problem||'').trim().slice(0,600);
   let hint='',fallback=false,material;
   try{
    const config=await credentials();
    if(level>1)try{material=await relatedMethod(question,record);}catch(error){if(context.signal?.aborted)throw error;}
    const text=coaching.hintPrompt(question,level,problem,material,current?.hints);
    const content=await questionContent(question,text);
    const output=await completeWithPi({...config,signal:context.signal,maxTokens:600,temperature:0.3,timeoutMs:60000,content});
    hint=String(output.text||'').trim().slice(0,600);
   }catch(error){if(context.signal?.aborted)throw error;}
   if(!hint||coaching.leaksAnswer(hint,question)){hint=coaching.SAFE_HINTS[level];fallback=true;}
   return save((item,now)=>{
    if(item.hintLevel>=level||item.attempts.some(attempt=>attempt.result==='correct'))throw Object.assign(new Error('本题进度已更新，请重新打开练习'),{status:409});
    item.hintLevel=level;item.hints=[...(item.hints||[]),{level,text:hint,at:now,...(!fallback&&material?{textbookRef:material.ref}:{})}];
    return {level,hint,fallback};
   });
  }
  if(channel==='practice:explain'){
   const explanation=String(input.explanation||'').trim().slice(0,600),hintCheck=String(input.hintCheck||'').trim().slice(0,600);
   if(!explanation&&!hintCheck)throw Object.assign(new Error('先用自己的话说一说你是怎么想的'),{status:422});
   let followUp='';
   if(explanation){
    const saved=context.role==='child'?(savedRecord===undefined?await learning.practiceFor(studentId(),record.id):savedRecord):null;
    const current=saved?.items[key];
    try{
     const config=await credentials();
     const content=await questionContent(question,coaching.explainPrompt(question,explanation,Boolean(current?.attempts.some(a=>a.result==='correct')),current?.hints,hintCheck));
     const output=await completeWithPi({...config,signal:context.signal,maxTokens:300,temperature:0.3,timeoutMs:45000,content});
     followUp=coaching.singleQuestion(output.text);
    }catch(error){if(context.signal?.aborted)throw error;}
    if(!followUp||coaching.leaksAnswer(followUp,question))followUp='你能说说为什么要这样做吗？';
   }
   const stored=await save(item=>{if(explanation){item.explanation=explanation;item.followUp=followUp;}if(hintCheck)item.hintCheck=hintCheck;return {};});
   return stored.preview?{...stored,followUp}:stored;
  }
  throw new Error('工作台不支持该操作');
 }
 const pendingFollowUps=new Map();
 async function followUpHistory(){
  const reports=await handlers.get('answers:list')();
  const [records,history]=await Promise.all([learning.records(),scopedTrainings.list()]);
  return require('./adaptive-correction.cjs').freshQuestions(reports,history,records.filter(r=>r.studentId===studentId()));
 }
 async function prepareFollowUp(id,input,context){
  const paper=await scopedAnswers.getPost(id), row=feedbackTarget(paper,context,input);
  const correction=row.childCorrection;
  if(correction?.stage!=='ready'||correction.version!==input.version) {
   return answers.correctQuestion(id,context.studentId,input,{enabled:automationSettings().practice});
  }
  const {confirmedTopicRefs}=require('./topic-refs.cjs');
  const {selectBankFollowUp}=require('./adaptive-correction.cjs');
  const refs=confirmedTopicRefs(row.topicRefs);
  // Multiple standards on one paper row do not identify which skill the child needs.
  const topicId=refs.length===1?refs[0].topicId:null;
  const key=JSON.stringify([id,input.questionIndex,input.reviewRevision,input.version]);
  if(pendingFollowUps.has(key))return pendingFollowUps.get(key);
  const work=(async()=>{
   let candidate=null, prepared=null;
   if(topicId&&automationSettings().practice){
    candidate=selectBankFollowUp(topicId,await followUpHistory());
    if(!candidate){
     try {prepared=await generateFollowUp(topicId);}
     catch(error){if(context.signal?.aborted || [401,403,429].includes(error.status))throw error;}
    }
   }
   return commitAssistance(async()=>{
    await context.guard?.();
    const enabled=automationSettings().practice===true;
    if(prepared&&enabled) {
     try {candidate=await trainings.checkedFollowUp(prepared,context.studentId);}
     catch(error){if(![409,422].includes(error.status))throw error;}
    }
    if(candidate&&enabled){
     const fresh=await followUpHistory();
     if(!coaching.onlineFormat(candidate)||!fresh(candidate))candidate=selectBankFollowUp(topicId,fresh);
    }
    return answers.correctQuestion(id,context.studentId,input,{enabled,candidate});
   });
  })();
  pendingFollowUps.set(key,work);
  try{return await work;}finally{pendingFollowUps.delete(key);}
 }
 const pendingWeekly=new Map();
 const weeklyCooldown=new Map();
 const failedWeekly=new Set();
 function prepareWeekly(context,numbers,existing,automatic){
  const learner=studentId(), week=numbers.weekStart;
  const key=learner+':'+week;
  if(pendingWeekly.has(key))return pendingWeekly.get(key);
  const guard=async()=>{
   await context.guard?.();
   if(automatic&&!automationSettings().weekly)throw Object.assign(new Error('本家庭已关闭自动周报'),{status:409});
  };
  const work=(async()=>{
   const config=await credentials();
   let parsed,output,revisionNote='';
   for(let attempt=0;attempt<2;attempt++){
    await guard();
    try{
     output=await completeWithPi({...config,signal:context.signal,maxTokens:1200,temperature:0.3,timeoutMs:90000,content:coaching.reportPrompt(numbers)+revisionNote});
     parsed=coaching.parseReport(output.text,numbers);
     break;
    }catch(error){
     if(attempt||context.signal?.aborted||[401,403,409].includes(error.status))throw error;
     revisionNote='\n重新生成完整 JSON。仅引用本次证据里的编号。给孩子的话只描述具体努力，用“比较两个量”描述分数大小练习，避免成绩、分数或排名等措辞。';
    }
   }
   return commitAssistance(async()=>{
    await guard();
    return learning.saveReport(learner,{weekStart:week,status:'draft',expectedRevision:existing?(existing._revision||1):null,
     numbers:{...numbers,observations:parsed.observations,suggestion:parsed.suggestion},...parsed,model:output.model||null});
   });
  })();
  pendingWeekly.set(key,work);
  return work.finally(()=>pendingWeekly.delete(key));
 }
 function scheduleWeekly(context,numbers,existing){
  if(!automationSettings().weekly||!numbers.evidence.length||existing?.status==='confirmed')return;
  const key=studentId()+':'+numbers.weekStart;
  if(pendingWeekly.has(key)||(weeklyCooldown.get(key)||0)>Date.now())return;
  if(existing){
   const {observations,suggestion,...previous}=existing.numbers||{};
   if(snapshotOf(previous)===snapshotOf(numbers))return;
  }
  for(const [k,until] of weeklyCooldown)if(until<=Date.now()){weeklyCooldown.delete(k);failedWeekly.delete(k);}
  weeklyCooldown.set(key,Date.now()+15*60000);
  void prepareWeekly(context,numbers,existing,true).then(()=>failedWeekly.delete(key),()=>failedWeekly.add(key));
 }
 async function practiceChannel(channel,args,context){
  const input=args[0]||{};
  if(PRACTICE_ACTIONS.has(channel))return runPracticeAction(channel,input,context);
  if(channel==='practice:state'){
   const record=checkChildRecord(await scopedTrainings.get(input.trainingId),context,'training');
   const saved=await learning.practiceFor(studentId(),record.id);
   const progress=trainingProgress(record,await scopedAnswers.listPosts(),saved);
   return {trainingId:record.id,progress,items:record.questions.map((q,i)=>{const key=coaching.questionKeyOf(record,q,i);return {questionKey:key,questionVersion:snapshotOf(q),format:coaching.onlineFormat(q),...itemView(saved?.items[key])};})};
  }
  if(channel==='growth:get'){
   const growth=await growthData(context.role==='child');
   const reports=await learning.reports(studentId());
   const weekStart=coaching.weekStartOf();
   const weekly=coaching.weeklyNumbers(growth,null,weekStart);
   scheduleWeekly(context,weekly,reports.find(r=>r.weekStart===weekStart));
   const confirmed=reports.find(r=>r.status==='confirmed');
   if(context.role==='child')return {...coaching.childGrowth(growth),nextSelfStudyReview:growth.nextSelfStudyReview,message:confirmed?{weekStart:confirmed.weekStart,text:confirmed.childMessage}:null};
   return {...coaching.parentGrowth(growth),studentId:studentId(),weekly,weeklyPreparation:pendingWeekly.has(studentId()+':'+weekStart)?'preparing':failedWeekly.has(studentId()+':'+weekStart)?'retry':undefined,reports:reports.slice(0,12)};
  }
  if(channel==='mastery:set'){
   requireParent(context);
   if(typeof input.topicId!=='string')throw new Error('请选择知识点');taxonomy.getTopic(input.topicId);
   return commitAssistance(async()=>{await context.guard?.();await learning.setMastery(studentId(),input.topicId,input.state,context);return coaching.parentGrowth(await growthData());});
  }
  if(channel==='report:draft'){
   requireParent(context);
   const weekStart=/^\d{4}-\d{2}-\d{2}$/.test(input.weekStart||'')?input.weekStart:coaching.weekStartOf();
   const reports=await learning.reports(studentId());
   const existing=reports.find(report=>report.weekStart===weekStart);
   if(existing?.status==='confirmed')throw Object.assign(new Error('本周周报已确认'),{status:409});
   return prepareWeekly(context,coaching.weeklyNumbers(await growthData(),null,weekStart),existing,false);
  }
  if(channel==='report:confirm'){
   requireParent(context);
   const weekStart=String(input.weekStart||'');
   if(!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)||!Number.isFinite(Date.parse(weekStart)))throw Object.assign(new Error('请选择有效周报日期'),{status:422});
   const existing=(await learning.reports(studentId())).find(r=>r.weekStart===weekStart);
   if(!existing&&input.manual!==true)throw new Error('请先生成本周周报');
   const childMessage=String(input.childMessage??existing?.childMessage??'').trim();
   if(!childMessage)throw new Error('请写一句给孩子的话');
   return commitAssistance(async()=>{
    await context.guard?.();
    const numbers=existing?.numbers||coaching.weeklyNumbers(await growthData(),null,weekStart);
    return learning.saveReport(studentId(),{weekStart,status:'confirmed',expectedRevision:input.expectedRevision===undefined?(existing?existing._revision||1:null):input.expectedRevision,numbers,childMessage,confirmedBy:context.username||'家长'});
   });
  }
  throw new Error('工作台不支持该操作');
 }
 async function execute(channel,args,context){
  if(channel==='students:list'){return students.list();}
  if(channel==='app:runtime-info')return {remoteDebugging:false};
  if(channel==='backup:create')return backup();if(channel==='backup:restore')return restore(args[0]);
  if(channel==='learning:coach'){
   const input=args[0]||{};let question, diagnosis, training;
   const learner=studentId();
   if(input.diagnosisId){
    const record=await learning.read(learner,input.diagnosisId);
    const graph=taxonomy.graphForDiagnosis(record);
    if(!graph)throw new Error('本诊断版本不支持继续提问');
    const current=record.status==='active'&&taxonomy.engine.nextItem(graph,record.session);
    if(current?.question.id===input.questionKey){question=current.question;diagnosis=record;}
    else if(record.session.answers.some(answer=>answer.qid===input.questionKey))question=taxonomy.engine.questionById(graph,input.questionKey);
    const choices=question&&shuffledChoices(record,question);
    if(choices)question={...question,choices,hideChoiceKeys:true};
   }
   else if(input.trainingId){training=checkChildRecord(await scopedTrainings.get(input.trainingId),context,'training');question=training.questions.find((q,index)=>coaching.questionKeyOf(training,q,index)===input.questionKey);}
   if(!question)throw new Error('请选择一份诊断或练习中的题目');
   const problem=String(input.problem||'').trim().slice(0,2000),message=String(input.prompt||'').trim().slice(0,2000);if(!message&&!problem)throw new Error('先写下你卡在哪里、想问什么');
   const config=await credentials();
   const material=await relatedMethod(question,training);
   const text=coachingPrompt(question,problem,message)+(material?'\n本册相关讲解中的方法用语：'+material.excerpt+'。':'');
   const content=await questionContent(question,text);
   const output=await completeWithPi({...config,signal:context.signal,maxTokens:1400,temperature:0.3,timeoutMs:60000,content});
   if(!output.text?.trim())throw new Error('AI 没有返回提示，请重试');
   const fallback=coaching.leaksAnswer(output.text,question);
   const result={advice:fallback?coaching.SAFE_HINTS[2]:output.text,engine:output.engine,model:output.model,visualInput:Array.isArray(content)};
   if(training&&context.role==='child')await persistPractice(context,training,input.questionKey,question,(item,now)=>{
    if(item.attempts.some(a=>a.result==='correct'))return;
    item.hintLevel=Math.max(item.hintLevel,1);
    const hints=item.hints||[];
    if(!hints.some(h=>h.level===item.hintLevel))item.hints=[...hints,{level:item.hintLevel,text:result.advice.slice(0,600),at:now,...(material&&!fallback?{textbookRef:material.ref}:{})}];
   });
   if(diagnosis)result.diagnosis=await commitAssistance(async()=>{
    if(context.signal?.aborted)throw Object.assign(new Error('求助已取消'),{status:409});
    await context.guard?.();
    return learning.markAssisted(learner,diagnosis.id,question.id,diagnosis._revision||1,context);
   });
   if(result.diagnosis&&context.role==='child')result.diagnosis=childDiagnosis(result.diagnosis);
   return result;
  }
  if(channel==='answers:feedback-question'){
   const result=await answers.updateFeedbackQuestion(args[0],context,args[1]);
   return context.role==='parent'?result:childAnswer(result);
  }
  if(channel==='answers:feedback-detail'||channel==='answers:reread-question'){
   requireParent(context);
   const [id,input]=args, post=await answers.readPost(id), row=feedbackTarget(post,context,input);
   const previous=post.feedbackPrevious?.[input.questionIndex];
   if(channel==='answers:feedback-detail'){
    let evidence;
    if(post.autoFeedback?.sourceSnapshot && row.feedbackDecision?.rule){
     const saved=await answers.readAutomaticFeedbackDraft(id,post.autoFeedback.sourceSnapshot);
     const sourceIndex=row.feedbackDecision.sourceIndex;
     const source=saved?.draft.review[Number.isInteger(sourceIndex)?sourceIndex:input.questionIndex];
     if(source && (Number.isInteger(sourceIndex)||source.questionNo===row.questionNo)){
      evidence=saved.draft.feedbackEvidence?.[source.questionNo];
     }
    }
    return {previous:previous?.questionNo===row.questionNo?previous:null,evidence};
   }
   const page=Number(row.feedbackDecision?.page || String(row.questionNo).match(/^(\d+)[-–—]/)?.[1]) || (post.pageOrder.length===1?1:0);
   const photo=row.feedbackIssue?.photo?.file;
   const original=row.feedbackDecision?.pageFile || post.pageOrder[page-1];
   const files=original?[original]:[...post.pageOrder];
   if(!files.length)throw new Error('作答缺少原图，请家长核对');
   if(photo)files.push(photo);
   const content=[{type:'text',text:'独立核对下面作答照片中的指定题，只输出 JSON {"questions":[{"questionNo":"原样回传","questionText":"题干","studentAnswer":"原笔迹","correctAnswer":"参考答案","result":"正确/部分正确/错误/未作答/待核对","errorType":"概念/计算/审题/方法/其他","solutionSummary":"依据"}]}。核对补拍和原题是否一致，定位或笔迹不清填待核对。题目位置：'+JSON.stringify({questionNo:row.questionNo,page,box:row.feedbackDecision?.box})}];
   let size=0;
   for (const file of files) {
    const image=await answers.resolveImage(id,file);
    size+=(await fs.stat(image.path)).size;
    if(size>20*1024*1024)throw Object.assign(new Error('图片超过 20 MB，请家长直接核对原图'),{status:422});
    content.push({type:'text',text:file===photo?'这道题的补拍照片':'作答原图第 '+(file===original?page:post.pageOrder.indexOf(file)+1)+' 页'},
      {type:'image',mimeType:image.mime,data:(await fs.readFile(image.path)).toString('base64')});
   }
   const output=await completeWithPi({...await credentials(),signal:context.signal,content,maxTokens:2200,temperature:0,timeoutMs:90000});
   await context.guard?.();
   feedbackTarget(await answers.readPost(id),context,input);
   const parsed=parseJsonObject(output.text);
   if(parsed.questions?.length!==1 || String(parsed.questions[0]?.questionNo || '')!==row.questionNo)throw new Error('AI 没有定位到同一道题，请看原图核对');
   const rows=normalizeReview(parsed);
   return rows[0];
  }
  if(channel==='answers:correct-question'){
   if(context.role!=='child')throw Object.assign(new Error('请用孩子账号订正'),{status:403});
   const result=args[1]?.action==='prepare-followup'?await prepareFollowUp(args[0],args[1],context):
    await answers.correctQuestion(args[0],context.studentId,args[1],{enabled:automationSettings().practice===true});
   return childAnswer(result);
  }
  if(PRACTICE_CHANNELS.has(channel))return practiceChannel(channel,args,context);
  if(channel==='training:export-pdf'||channel==='training:print'){const record=checkChildRecord(await scopedTrainings.get(args[0]),context,'training');if(channel==='training:print'&&record.status!=='approved')throw Object.assign(new Error('请先发布练习，再打开打印版'),{status:422});return renderPdf({kind:'training',record,answers:Boolean(args[1])});}
  if(channel==='posts:pdf'||channel==='answers:export-pdf'){const kind=channel.startsWith('posts:')?'posts':'answers',store=kind==='posts'?scopedPosts:scopedAnswers;const record=await store.getPost(args[0]);return renderPdf({kind,record,order:args[1]});}
  if(channel==='workspace:export-pdf'||channel==='mistakes:export-pdf'){
   const input=args[1]||{};let records;
   if(input.answerId){const record=await scopedAnswers.getPost(input.answerId);if(record.reviewStatus!=='confirmed')throw new Error('请先确认批阅');records=[record];}
   else {records=await Promise.all((await scopedAnswers.listPosts()).filter(r=>r.reviewStatus==='confirmed').map(r=>scopedAnswers.getPost(r.id)));}
   return renderPdf({kind:'report',records,selection:input.selection,mistakesOnly:channel==='mistakes:export-pdf'||input.mistakesOnly===true,title:String(args[0]||'学习记录').slice(0,160)});
  }
  const handler=handlers.get(channel);if(!handler)throw new Error('工作台不支持该操作');
  let result=await handler(...args);
  if(context.role==='child'){
   if(channel==='learning:list')result=result.map(childDiagnosis);
   if(channel.startsWith('learning:')&&result?.origin)result=childDiagnosis(result);
   if(channel==='answers:list')result=result.map(childAnswer);
   if(channel==='answers:get')result=childAnswer(result);
   if(channel==='training:list')result=result.filter(r=>r.status==='approved').map(r=>({id:r.id,studentId:r.studentId,topic:r.topic,source:r.source,createdAt:r.createdAt,status:r.status,_revision:r._revision,progress:r.progress,questions:r.questions.map(q=>({itemId:q.itemId,questionId:q.questionId,topicId:q.topicId,topicName:q.topicName,topicGrade:q.topicGrade,topicSemester:q.topicSemester,prompt:q.prompt,figure:q.figure,choices:q.choices,hideChoiceText:q.hideChoiceText,answer:'请完成后与家长核对',explanation:''}))}));
   if(channel==='ai:get-settings')result={hasKey:Boolean(result.hasKey),engine:'pi-ai'};
  }
  return result;
 }
 async function media(id,file,context){if(!UUID_PATTERN.test(id))throw new Error('资料编号无效');for(const store of [posts,answers]){try{const record=await store.getPost(id);if(record.studentId!==context.studentId)throw Object.assign(new Error('图片不属于当前学生'),{status:403});const image=await store.resolveImage(id,file);return {data:await fs.readFile(image.path),mime:image.mime};}catch(error){if(error.code!=='ENOENT')throw error;}}throw new Error('图片不存在');}
 return {execute,media};
}
module.exports={createWorkspaceOperations};
