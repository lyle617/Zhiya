const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {LearningWorkspace}=require('../core/learning-workspace.cjs');
const taxonomy=require('../core/taxonomy.cjs');
const {deriveGrowth,weeklyNumbers,childGrowth,checkAnswer}=require('../core/practice-coaching.cjs');

test('diagnosis growth follows the child who submitted each answer, including after a reference or undo',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'diagnosis-growth-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=new LearningWorkspace(dir,taxonomy),student=randomUUID();
 const input={grade:undefined,topicIds:['cnm_p010'],mode:'screen'};
 const start=()=>store.start(student,input);
 async function submit(s,role,extra={}){
  const q=taxonomy.questions.find(q=>q.id===s.question.questionId);
  return store.answer(student,s.id,{questionId:q.id,text:q.answer,...extra},{role});
 }
 const parent=await start();
 await submit(parent,'parent',{actorRole:'child'});
 const child=await start();
 await submit(child,'child');
 const again=await store.undo(student,child.id);
 await submit(again,'child');
 const manual=await start();
 await submit(manual,'child',{revealReference:true});
 await submit(manual,'child',{selfVerdict:'correct'});
 const old=await start();
 await submit(old,undefined);
 const growth=deriveGrowth({diagnosisRecords:await store.records()});
 assert.equal(growth.diagnosisAttempts,2);
 assert.equal(growth.independentCorrect,0);
 assert.equal(growth.assistedCorrect,1);
 assert.equal(growth.practiceDays,1);
});

test('learning differences use original child answers and distinct days, never inferred diagnosis or paper correctness',()=>{
 const topicId='cnm_p010',qs=taxonomy.questions.filter(q=>q.topicId===topicId),studentId=randomUUID();
 function record(q,day,opts={}){
  const result=opts.result||'correct',assisted=opts.assisted===true;
  return {kind:'diagnosis',id:randomUUID(),studentId,sourceVersion:taxonomy.version,questionPoolVersion:taxonomy.questionPoolVersion,selfStudyVersion:taxonomy.selfStudyVersion,selfStudy:opts.selfStudy===true,
   assistedQuestions:assisted?[q.id]:[],session:{targets:[topicId],answers:[{qid:q.id,id:topicId,text:q.answer,result,assisted}]},
   history:[{questionId:q.id,topicId,prompt:q.prompt,at:day+'T01:00:00Z',result,actorRole:opts.actor||'child',judgedBy:'machine',assisted}]};
 }
 const diagnosisRecords=[record(qs[0],'2026-11-23',{assisted:true}),record(qs[1],'2026-11-24',{selfStudy:true}),record(qs[2],'2026-11-25',{actor:'parent'})];
 let g=deriveGrowth({diagnosisRecords});
 assert.equal(g.independentCorrect,1);assert.equal(g.topics[0].state,'learning');assert.equal(g.diagnosisAttempts,1);assert.equal(g.selfStudyAttempts,1);
 assert.equal(childGrowth(g).assistedToIndependent[0].topicId,topicId);
 diagnosisRecords.push(record(qs[3],'2026-11-25'));
 g=deriveGrowth({diagnosisRecords});
 assert.equal(g.topics[0].state,'mastered');assert.equal(g.practiceDays,3);
 const n=weeklyNumbers(g,null,'2026-11-23');
 assert.equal(n.selfStudyAttempts,1);assert.equal(n.diagnosisAttempts,2);assert.equal(n.independentCorrect,2);
 assert.equal(n.topicProgress[0].independentDays,2);
});

test('numeric answer checks respect reduced fraction, requested decimal places and units',()=>{
 assert.equal(checkAnswer({prompt:'把 6/8 约成最简分数。',answer:'3/4'},'6/8').result,'wrong');
 assert.equal(checkAnswer({prompt:'7.96 保留一位小数是多少？',answer:'8.0'},'8').result,'wrong');
 assert.equal(checkAnswer({prompt:'小棒长多少厘米？',answer:'4'},'4秒').result,'wrong');
});

test('a revealed diagnosis reference follows the same bank task into another route, without crediting a parent preview',()=>{
 const q=taxonomy.questions.find(q=>q.id==='cnm_p010_q1'),studentId=randomUUID(),trainingId=randomUUID(),at='2026-11-25T03:01:00Z';
 const base={id:randomUUID(),studentId,sourceVersion:taxonomy.version,questionPoolVersion:taxonomy.questionPoolVersion,
  session:{answers:[{qid:q.id,id:q.topicId,text:'0',result:'wrong'}]},history:[{questionId:q.id,topicId:q.topicId,at:'2026-11-25T03:00:00Z',result:'wrong',actorRole:'child',judgedBy:'machine'}]};
 const trainings=[{id:trainingId,questions:[{...q,questionId:q.id,sourceVersion:taxonomy.version}]}];
 const practiceRecords=[{studentId,trainingId,items:{[q.id]:{topicId:q.topicId,attempts:[{at,result:'correct',hintLevel:0}]}}}];
 const data={diagnosisRecords:[base],trainings,practiceRecords};
 assert.equal(deriveGrowth(data).independentCorrect,0);
 assert.equal(weeklyNumbers(deriveGrowth(data),null,'2026-11-23').assistedCorrect,1);
 base.history[0].actorRole='parent';
 assert.equal(deriveGrowth(data).independentCorrect,1);
});

test('first independent or assisted success can be revisited tomorrow without leaving an old mastered reminder',()=>{
 const topicId='cnm_p010',now=new Date('2026-11-24T09:00:00Z');
 const attempt=(day,hintLevel)=>({at:day+'T09:00:00Z',result:'correct',hintLevel});
 const derive=attempts=>deriveGrowth({now,practiceRecords:[{trainingId:'online',items:{q1:{topicId,attempts}}}]});
 assert.equal(derive([attempt('2026-11-23',1)]).reviewDue[0]?.topicId,topicId);
 assert.equal(derive([attempt('2026-11-23',0)]).reviewDue[0]?.topicId,topicId);
 assert.equal(derive([attempt('2026-11-23',0),attempt('2026-11-24',0)]).reviewDue.length,0);
 assert.equal(derive([attempt('2026-11-24',1)]).reviewDue.length,0);
 const paper={id:'paper',subject:'数学',reviewStatus:'confirmed',collectedAt:'2026-11-23T09:00:00Z',review:[{result:'正确',topicRefs:[{topicId,sourceVersion:taxonomy.version,status:'confirmed'}]}]};
 assert.equal(deriveGrowth({answers:[paper],now}).reviewDue.length,0);
});

test('a diagnostic-only week retains cited observations when there is no short practice or paper to follow up',()=>{
 const {parseReport,reportPrompt}=require('../core/practice-coaching.cjs');
 const topicId='cnm_p010',day='2026-11-25';
 const evidence=['诊断','自学'].map((source,i)=>({ref:'Q'+(i+1),source,day,topic:'加法',topicIds:[topicId],diagnosisId:randomUUID(),questionKey:'q'+i,prompt:'有 3 只又来了 2 只，一共有几只？',result:'对',assisted:false}));
 const numbers={evidence,topicProgress:[{topicId,refs:['Q1','Q2']}]};
 const output={observations:[{refs:['Q1','Q2']}],childMessage:'你能自己检查了。',suggestion:{topicId,ref:'Q2'}};
 const report=parseReport(JSON.stringify(output),numbers);
 assert.deepEqual(report.citations,['Q1','Q2']);
 assert.match(report.observations[0].summary,/独立做对 2 题次/);
 assert.equal(report.suggestion,null);
 const prompt=reportPrompt(numbers);
 const sources=JSON.parse(prompt.split('证据：').at(-1));
 assert.deepEqual(sources.map(e=>e.canSuggestPractice),[false,false]);
 assert.match(prompt,/canSuggestPractice/);
});

test('undo removes an attempt but preserves the child reference exposure for another copy on the same day',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'diagnosis-undo-growth-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=new LearningWorkspace(dir,taxonomy),studentId=randomUUID();
 const run=async role=>{
  const session=await store.start(studentId,{topicIds:['cnm_p010'],mode:'screen'});
  const q=taxonomy.questions.find(q=>q.id===session.question.questionId);
  const done=await store.answer(studentId,session.id,{questionId:q.id,text:q.answer},{role});
  const at=done.history[0].at;
  await store.undo(studentId,session.id);
  const diagnosis=await store.read(studentId,session.id);
  assert.equal(diagnosis.history.length,0);
  const trainingId=randomUUID();
  const practiceRecords=[{studentId,trainingId,items:{[q.id]:{topicId:q.topicId,attempts:[{at,hintLevel:0,result:'correct'}]}}}];
  const trainings=[{id:trainingId,questions:[{...q,sourceVersion:taxonomy.version,questionId:q.id}]}];
  return deriveGrowth({diagnosisRecords:[diagnosis],trainings,practiceRecords});
 };
 assert.equal((await run('child')).independentCorrect,0);
 assert.equal((await run('parent')).independentCorrect,1);
});

test('a changed audit manifest preserves an unchanged, still-approved completed question in growth',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'old-study-growth-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=new LearningWorkspace(dir,taxonomy),studentId=randomUUID();
 const record=await store.start(studentId,{selfStudy:true,topicIds:['cnm_p010']});
 const q=taxonomy.selfStudyQuestions.find(q=>q.id===record.question.questionId);
 await store.answer(studentId,record.id,{questionId:q.id,text:q.answer},{role:'child'});
 const finished=await store.read(studentId,record.id);
 finished.selfStudyVersion='a'.repeat(64);
 assert.equal(deriveGrowth({diagnosisRecords:[finished]}).independentCorrect,1);
});
