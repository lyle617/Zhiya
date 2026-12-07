const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{randomUUID,randomBytes}=require('node:crypto');
const coaching=require('../core/practice-coaching.cjs');
const {LearningWorkspace,validateLearningRecord}=require('../core/learning-workspace.cjs');
const {createWorkspaceOperations}=require('../core/workspace-operations.cjs');
const {trainingProgress}=require('../core/training-progress.cjs');

async function receiptFixture(t, credentials=async()=>{throw new Error('AI offline');}){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'practice-receipts-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const studentId=randomUUID(),trainingId=randomUUID();
 const record={id:trainingId,studentId,status:'approved',questions:[{questionId:'q1',prompt:'2+2',answer:'4'},{questionId:'q2',prompt:'3+3',answer:'6'}]};
 const context={role:'child',studentId};
 const open=()=>createWorkspaceOperations({handlers:new Map(),posts:{},answers:{listPosts:async()=>[]},trainings:{get:async()=>record},learning:new LearningWorkspace(directory),studentId:()=>studentId,credentials});
 const input={trainingId,questionKey:'q1',operationId:randomUUID()};
 return {open,input,context,record};
}

test('replaying an incorrect answer after reopening returns its receipt without counting a second attempt',async t=>{
 const {open,input,context}=await receiptFixture(t);
 const first=await open().execute('practice:check',[{...input,answer:'3'}],context);
 const repeated=await open().execute('practice:check',[{...input,answer:'3'}],context);
 assert.deepEqual(repeated,first);
 assert.equal(repeated.attempts.length,1);
 const newAttempt=await open().execute('practice:check',[{...input,operationId:randomUUID(),answer:'3'}],context);
 assert.equal(newAttempt.attempts.length,2);
});

test('a practice receipt is bound to the question, operation and answer that created it',async t=>{
 const {open,input,context,record}=await receiptFixture(t);
 await open().execute('practice:check',[{...input,answer:'3'}],context);
 await assert.rejects(open().execute('practice:check',[{...input,answer:'4'}],context),{status:409});
 await assert.rejects(open().execute('practice:check',[{...input,questionKey:'q2',answer:'3'}],context),{status:409});
 await assert.rejects(open().execute('practice:skip',[input],context),{status:409});
 record.questions[0].prompt='5-1';
 await assert.rejects(open().execute('practice:check',[{...input,answer:'3'}],context),{status:409});
});

test('an offline hint can be replayed without consuming the next hint level or calling AI again',async t=>{
 let calls=0;
 const {open,input,context}=await receiptFixture(t,async()=>{calls++;throw new Error('AI offline');});
 const first=await open().execute('practice:hint',[input],context);
 const repeated=await open().execute('practice:hint',[input],context);
 assert.equal(first.level,1);
 assert.equal(first.fallback,true);
 assert.deepEqual(repeated,first);
 assert.equal(calls,1);
 const next=await open().execute('practice:hint',[{...input,operationId:randomUUID()}],context);
 assert.equal(next.level,2);
 assert.equal(calls,2);
});

test('mixed practice keeps outstanding online and paper work separate across students',()=>{
 const training={id:'group',studentId:'child',status:'approved',questions:[
  {questionId:'q1',answer:'8'},{questionId:'q2',answer:'4'},{questionId:'q3',questionType:'application',answer:'12'}
 ]};
 const practice={trainingId:'group',studentId:'child',items:{q1:{skipped:true,attempts:[]}}};
 const photo={id:'photo',studentId:'child',trainingId:'group',reviewStatus:'pending',trainingSubmission:'paper-questions'};
 assert.equal(trainingProgress(training,[{...photo,studentId:'other'}],null).linkedCount,0);
 assert.equal(trainingProgress(training,[],{...practice,studentId:'other'}).status,'ready');
 assert.equal(trainingProgress(training,[],practice).resumeIndex,1);
 assert.equal(trainingProgress(training,[photo],null).childTodo,true);
 const historical=trainingProgress(training,[{...photo,trainingSubmission:undefined,reviewStatus:'confirmed'}],null);
 assert.equal(historical.complete,true);assert.equal(historical.solved,0);
 practice.items.q2={attempts:[{result:'correct',hintLevel:2}]};
 const skipped=trainingProgress(training,[photo],practice);
 assert.equal(skipped.resumeIndex,0);assert.equal(skipped.skipped,1);assert.equal(skipped.assisted,1);
 assert.equal(skipped.childTodo,true);assert.equal(skipped.pendingAnswerId,'photo');
 assert.equal(trainingProgress(training,[{...photo,reviewStatus:'confirmed'}],practice).complete,false);
 practice.items.q1={attempts:[{result:'correct',hintLevel:0}]};
 const missing=trainingProgress(training,[],practice);
 assert.equal(missing.status,'awaiting_photo');assert.equal(missing.resumeIndex,2);
 const submitted=trainingProgress(training,[photo],practice);
 assert.equal(submitted.status,'awaiting_review');assert.equal(submitted.childTodo,false);
 const graded=trainingProgress(training,[{...photo,reviewStatus:'confirmed'}],practice);
 assert.equal(graded.status,'complete');assert.equal(graded.reportId,'photo');assert.equal(graded.independent,1);
 const printed=trainingProgress({...training,questions:training.questions.slice(0,2)},[{...photo,reviewStatus:'confirmed'}],null);
 assert.equal(printed.wholePaper,true);assert.equal(printed.complete,true);assert.equal(printed.solved,0);
});

test('online checking accepts choice keys, numbers with units and simple true/false, and routes long answers to paper',()=>{
 const choice={answer:'B',choices:[{key:'A',text:'3'},{key:'B',text:'4'}]};
 assert.equal(coaching.onlineFormat(choice),'choice');
 assert.equal(coaching.checkAnswer(choice,' b ').result,'correct');
 assert.equal(coaching.checkAnswer(choice,'A').result,'wrong');
 assert.equal(coaching.checkAnswer({answer:'9'},'９').result,'correct');
 assert.equal(coaching.checkAnswer({answer:'9个'},'9').result,'correct');
 assert.equal(coaching.checkAnswer({answer:'9个'},'8个').result,'wrong');
 assert.equal(coaching.checkAnswer({answer:'9厘米'},'9米').unitMismatch,true);
 assert.equal(coaching.checkAnswer({answer:'错误'},'错').result,'correct');
 assert.equal(coaching.checkAnswer({answer:'正确'},'×').result,'wrong');
 assert.equal(coaching.onlineFormat({answer:'不对。先算乘法，再算加法。'}),null);
 assert.equal(coaching.onlineFormat({answer:'12',questionType:'application'}),null);
 assert.equal(coaching.checkAnswer({answer:'不对。先算乘法'},'x').result,'manual');
 assert.throws(()=>coaching.checkAnswer({answer:'9'},'九个半'),/一个数/);
});

test('hint leak check rejects the reference answer and keeps hints that only reuse numbers in the prompt',()=>{
 const q={prompt:'3 + 4 = ____',answer:'7'};
 assert.equal(coaching.leaksAnswer('先数一数 3，再接着数 4 个。你数到几了？',q),false);
 assert.equal(coaching.leaksAnswer('合起来就是 7。',q),true);
 assert.equal(coaching.leaksAnswer('答案是七',q),true);
 assert.equal(coaching.leaksAnswer('应该选 B',{prompt:'选一选',answer:'B',choices:[]}),true);
 assert.equal(coaching.leaksAnswer('这句话是错误的',{prompt:'判断：2+2=5',answer:'错误'}),true);
 assert.equal(coaching.singleQuestion('为什么先数 3？还有别的吗？'),'为什么先数 3？');
 assert.equal(coaching.singleQuestion('很好'),'你能说说为什么要这样做吗？');
});

test('coaching prompts build on the child’s received hints and self-check without sending the answer',()=>{
 const question={prompt:'3 + 4 = ____',answer:'7',topicId:'cnm_p010'};
 const prior=[{level:1,text:'先圈出已知的数。'},{level:2,text:'试试画两组圆点。'}];
 const hint=coaching.hintPrompt(question,3,'我不知道怎么开始',null,prior);
 assert.match(hint,/先圈出已知的数/);
 assert.match(hint,/试试画两组圆点/);
 assert.match(hint,/我不知道怎么开始/);
 const explain=coaching.explainPrompt(question,'我从三开始数',true,prior,'我又画一遍');
 assert.match(explain,/试试画两组圆点/);
 assert.match(explain,/我又画一遍/);
 assert.doesNotMatch(explain,/"answer"|参考答案：7/);
});

test('mastery needs two separate independent days after the last mistake and schedules 1/3/7 day review',()=>{
 const training={id:randomUUID(),questions:[{questionId:'q1',topicId:'cnm_p010',prompt:'1+1'},{questionId:'q2',topicId:'cnm_p010',prompt:'1+2'}]};
 const at=day=>new Date(Date.parse('2026-11-20T02:00:00Z')+day*86400000).toISOString();
 const record=items=>({kind:'practice',trainingId:training.id,items});
 const first={hintLevel:1,attempts:[{result:'wrong',at:at(0),hintLevel:0},{result:'correct',at:at(0),hintLevel:1}]};
 let growth=coaching.deriveGrowth({practiceRecords:[record({q1:first})],trainings:[training],now:new Date(at(0))});
 let topic=growth.topics[0];
 assert.equal(topic.state,'learning');assert.equal(topic.assistedCorrect,1);assert.equal(topic.review.dueDate,coaching.localDate(at(1)));assert.equal(topic.review.due,false);
 assert.equal(growth.turnedAround.length,0);
 growth=coaching.deriveGrowth({practiceRecords:[record({q1:first,q2:{hintLevel:0,attempts:[{result:'correct',at:at(1),hintLevel:0}]}})],trainings:[training],now:new Date(at(1))});
 topic=growth.topics[0];
 assert.equal(topic.independentOccasions,1);assert.equal(topic.state,'learning');assert.equal(topic.review.step,2);
 growth=coaching.deriveGrowth({practiceRecords:[record({q1:first,q2:{hintLevel:0,attempts:[{result:'correct',at:at(1),hintLevel:0},{result:'correct',at:at(4),hintLevel:0}]}})],trainings:[training],now:new Date(at(4))});
 // Auto mastery keeps the 7-day retention check; only a parent override clears it.
 assert.equal(growth.topics[0].state,'mastered');assert.equal(growth.topics[0].review.step,3);assert.equal(growth.topics[0].review.dueDate,coaching.localDate(at(0+7)));
 growth=coaching.deriveGrowth({practiceRecords:[],trainings:[],mastery:{overrides:{cnm_p010:{state:'mastered'}}}});
 assert.equal(growth.topics[0].state,'mastered');assert.equal(growth.topics[0].overridden,true);
 const child=coaching.childGrowth(growth);assert.doesNotMatch(JSON.stringify(child),/accuracy|wrong|正确率/);
});

test('weekly report keeps program numbers and refuses scores in the child message',()=>{
 const growth={events:[{source:'practice',at:'2026-11-24T02:00:00Z',topicId:'cnm_p010',prompt:'1+1',result:'correct',assisted:false,hintLevel:0,confidence:3}],topics:[],reviewDue:[],turnedAround:[]};
 const numbers=coaching.weeklyNumbers(growth,{accuracy:80},'2026-11-23');
 assert.equal(numbers.practiceAttempts,1);assert.equal(numbers.independentCorrect,1);assert.equal(numbers.evidence[0].ref,'Q1');
 assert.equal(coaching.weekStartOf(new Date('2026-11-27T06:00:00Z')),'2026-11-23');
 const data={observations:[{refs:['Q1']}],childMessage:'你自己检查了一遍，真用心！'};
 const parsed=coaching.parseReport(JSON.stringify(data),numbers);
 assert.deepEqual(parsed.citations,['Q1']);assert.match(parsed.narrative,/独立做对 1 题次/);
 assert.throws(()=>coaching.parseReport(JSON.stringify({...data,observations:[{refs:['Q1'],summary:'做错了99题'}]}),numbers),/观察/);
 assert.throws(()=>coaching.parseReport(JSON.stringify({...data,childMessage:'正确率100%'}),numbers),/分数或排名/);
 assert.throws(()=>coaching.parseReport('{"narrative":"好","childMessage":"加油","citations":[]}',numbers),/引用/);
});

test('weekly charts count one question per day, retain assistance and show paper questions and pending submissions separately',()=>{
 const topicId='cnm_p010',otherId='cnm_p011',trainingId=randomUUID(),answerId=randomUUID();
 const at=(date,hour=8)=>'2026-11-'+date+'T'+String(hour).padStart(2,'0')+':00:00Z';
 const attempt=(date,hour,result,hintLevel)=>({at:at(date,hour),result,hintLevel});
 const practiceRecords=[{trainingId,items:{first:{topicId,attempts:[attempt(22,8,'correct',0),attempt(23,8,'wrong',0),attempt(23,9,'correct',2)]},second:{topicId,attempts:[attempt(24,8,'correct',0)]}}}];
 const topicRefs=[topicId,otherId].map(id=>({topicId:id,status:'confirmed',sourceVersion:require('../core/taxonomy.cjs').version}));
 const answers=[{id:answerId,collectedAt:at(25),reviewStatus:'confirmed',review:[{questionNo:'3a',questionText:'分一分',topicRefs,result:'正确'},{result:'待核对'}]},{id:randomUUID(),collectedAt:at(25),reviewStatus:'pending'}];
 const n=coaching.weeklyNumbers(coaching.deriveGrowth({practiceRecords,answers}),null,'2026-11-23');
 assert.equal(n.practiceAttempts,2);assert.equal(n.assistedCorrect,1);assert.equal(n.practiceWrong,0);assert.equal(n.paperQuestions,1);assert.equal(n.paperPending,1);assert.equal(n.pendingSubmissions,1);
 assert.equal(n.daily.length,7);assert.equal(n.daily[0].assistedCorrect,1);assert.equal(n.daily[1].independentCorrect,1);assert.equal(n.daily[2].paperCorrect,1);
 const paper=n.evidence.find(e=>e.questionNo==='3a');
 assert.equal(paper.answerId,answerId);assert.equal(paper.prompt,'分一分');assert.deepEqual(paper.topicIds,[topicId,otherId]);
 assert.equal(n.topicProgress.find(t=>t.topicId===topicId).independentDays,1);
 const earlier=coaching.weeklyNumbers(coaching.deriveGrowth({practiceRecords,answers}),null,'2026-11-16');
 assert.equal(earlier.topicProgress[0].independentDays,1);assert.equal(earlier.practiceAttempts,1);
 const data={observations:[{refs:['Q1']}],childMessage:'你愿意再试一次。'};
 assert.throws(()=>coaching.parseReport(JSON.stringify({...data,suggestion:{ref:'Q1',topicId:otherId}}),n),/与所引作答不符/);
 assert.throws(()=>coaching.parseReport(JSON.stringify({...data,observations:[{refs:['Q999']}]}),n),/不存在/);
 assert.throws(()=>coaching.parseReport(JSON.stringify({...data,observations:[{refs:['Q1','Q2']}]}),n),/不一致/);
 const events=[{source:'practice',trainingId,questionKey:'retry',topicId,at:at(24,8),result:'wrong',confidence:3},{source:'practice',trainingId,questionKey:'retry',topicId,at:at(24,9),result:'wrong'}];
 assert.equal(coaching.weeklyNumbers({events,turnedAround:[]},null,'2026-11-23').confidentButWrong,0);
});

test('weekly counts merge a repeated bank task across trainings with its latest source and earlier help',()=>{
 const topicId='cnm_p010',id='bank-a',base={questionId:id,topicId,prompt:'2+1',origin:{kind:'bank',questionId:id}};
 const trainings=[base,base,{...base,prompt:'2+4'},{topicId,prompt:'2+1'},{topicId,prompt:'2+1'}].map((q,i)=>({id:'training-'+i,questions:[q]}));
 const practiceRecords=trainings.map((r,i)=>({trainingId:r.id,items:{[coaching.questionKeyOf(r,r.questions[0],0)]:{topicId,attempts:[{at:'2026-11-24T0'+i+':00:00Z',result:i===0?'wrong':'correct',hintLevel:i===0?2:0}]}}}));
 const answers=['paper1','paper2'].map(id=>({id,collectedAt:'2026-11-24T12:00:00Z',reviewStatus:'confirmed',review:[{questionNo:'1',questionText:'2+1',result:'正确'}]}));
 const numbers=coaching.weeklyNumbers(coaching.deriveGrowth({trainings,practiceRecords,answers}),null,'2026-11-23');
 assert.equal(numbers.practiceAttempts,4);assert.equal(numbers.paperQuestions,2);
 const merged=numbers.evidence.find(e=>e.trainingId==='training-1');
 assert.equal(merged.result,'对');assert.equal(merged.assisted,true);assert.equal(merged.hintLevel,2);assert.equal(merged.questionKey,id);
 assert.equal(numbers.evidence.some(e=>e.trainingId==='training-0'),false);
 practiceRecords[1].items[id].attempts.push({at:'2026-11-25T01:00:00Z',result:'correct',hintLevel:0});
 const next=coaching.weeklyNumbers(coaching.deriveGrowth({trainings,practiceRecords,answers}),null,'2026-11-23');
 assert.equal(next.practiceAttempts,5);assert.equal(next.daily[2].independentCorrect,1);
});

test('growth and weekly mastery share chronological same-day assistance across copies of one bank question',()=>{
 const topicId='cnm_p010',key='bank-a',question={questionId:key,topicId,prompt:'2+1',origin:{kind:'bank',questionId:key}};
 const trainings=['first','second'].map(id=>({id,questions:[question]}));
 const record=(trainingId,attempts,hints=[])=>({trainingId,items:{[key]:{topicId,attempts,hints}}});
 const attempt=(at,result,hintLevel=0)=>({at,result,hintLevel});
 const practiceRecords=[record('second',[attempt('2026-11-29T02:00:00Z','correct'),attempt('2026-11-30T02:00:00Z','correct')]),
  record('first',[attempt('2026-11-28T02:00:00Z','wrong'),attempt('2026-11-29T01:00:00Z','wrong',2)])];
 const derive=mastery=>coaching.deriveGrowth({practiceRecords,trainings,mastery,now:new Date('2026-11-30T03:00:00Z')});
 const growth=derive(),topic=growth.topics[0];
 assert.equal(topic.independentOccasions,1);assert.equal(topic.autoState,'learning');assert.equal(topic.review.step,2);
 assert.equal(growth.assistedCorrect,1);assert.equal(growth.independentCorrect,1);assert.equal(topic.assistedCorrect,1);
 assert.equal(coaching.childGrowth(growth).independentCorrect,1);
 assert.equal(growth.turnedAround[0].at,'2026-11-30T02:00:00Z');
 const previousWeek=coaching.weeklyNumbers(growth,null,'2026-11-23');
 assert.equal(previousWeek.topicProgress[0].independentDays,0);assert.equal(previousWeek.assistedCorrect,1);
 assert.equal(coaching.weeklyNumbers(growth,null,'2026-11-30').topicProgress[0].independentDays,1);
 const manual=derive({overrides:{[topicId]:{state:'mastered'}}});assert.equal(manual.topics[0].state,'mastered');assert.equal(manual.topics[0].autoState,'learning');
 practiceRecords[1]=record('first',[],[{at:'2026-11-29T01:00:00Z',level:2}]);
 assert.equal(derive().assistedCorrect,1);
 practiceRecords[1].items[key].hints[0].at='2026-11-29T03:00:00Z';
 assert.equal(derive().independentCorrect,2);
});

test('weekly advice preserves only preceding same-student same-day canonical hint pages, including on revalidation',async()=>{
 const topicId='cnm_p010',key='bank-a',prompt='2+1',day='2026-11-24',weekStart='2026-11-23',studentId='student';
 const page=n=>({bookId:'e'.repeat(64),pdfPage:n,relation:'related',title:'合成教材'});
 const hints=(at,n)=>[{at:day+'T'+at+':00Z',level:1,...(n?{textbookRef:page(n)}:{})}];
 const configs=[['A',studentId,topicId,hints('01:00',2)],['B',studentId,topicId,[]],['C',studentId,'cnm_p011',hints('01:00',3)],['D','sibling',topicId,hints('01:00',4)],['E',studentId,topicId,hints('03:00',5)],['F',studentId,topicId,hints('01:00')]];
 const trainings=configs.map(([id,studentId,topicId])=>({id,studentId,status:'approved',questions:[{questionId:key,topicId,prompt,origin:{kind:'bank',questionId:key}}]}));
 const records=configs.map(([trainingId,studentId,topicId,hints])=>({trainingId,studentId,items:{[key]:{topicId,hints,attempts:trainingId==='B'?[{at:day+'T02:00:00Z',result:'correct',hintLevel:0},{at:'2026-11-25T02:00:00Z',result:'correct',hintLevel:0}]:[]}}}));
 const weekly=coaching.weeklyNumbers(coaching.deriveGrowth({practiceRecords:records,trainings}),null,weekStart);
 assert.deepEqual(weekly.evidence[0].textbookRefs.map(p=>p.pdfPage),[2]);assert.deepEqual(weekly.evidence[1].textbookRefs,[]);
 const {ref}=weekly.evidence[0],pointer={weekStart,ref,sourceId:'B',questionKey:key};
 const report={weekStart,citations:[ref],createdAt:day+'T02:30:00Z',numbers:{...weekly,suggestion:{topicId,ref}}};
 const deps={reports:[report],trainings:{get:async()=>trainings[1],list:async()=>trainings},practiceRecords:async()=>records};
 const resolve=()=>coaching.resolveReportEvidence(pointer,topicId,deps);
 assert.deepEqual((await resolve()).textbookRefs.map(p=>p.pdfPage),[2]);
 const {buildPracticeContext,assertPracticeSourcesCurrent}=require('../core/practice-context.cjs');
 const contextDeps={studentId,taxonomy:require('../core/taxonomy.cjs'),resolveReportEvidence:resolve,resolveMaterials:(_topic,refs)=>refs,verifyMaterials:async()=>{}};
 const draft=await buildPracticeContext({topicId,reportEvidence:pointer},contextDeps);
 assert.deepEqual(draft.materials.map(p=>p.pdfPage),[2]);
 await assertPracticeSourcesCurrent(draft,contextDeps);
 records[0].items[key].hints=[];
 records[4].items[key].hints[0].textbookRef=page(2);
 records[1].items[key].attempts.push({at:day+'T04:00:00Z',result:'correct',hintLevel:0});
 await assert.rejects(resolve(),{status:409});
 await assert.rejects(assertPracticeSourcesCurrent(draft,contextDeps),{status:409});
 delete weekly.evidence[0].at;await assert.rejects(resolve(),{status:409});
});

test('weekly material references must still belong to the original question during preparation and publication',async()=>{
 const taxonomy=require('../core/taxonomy.cjs'),{buildPracticeContext,assertPracticeSourcesCurrent}=require('../core/practice-context.cjs');
 const topicId='cnm_p010',weekStart='2026-11-23',sourceId=randomUUID(),questionNo='2',ref='Q1',prompt='合成题 2+3';
 const page={bookId:'c'.repeat(64),pdfPage:12,relation:'source',title:'合成教材'};
 const question={questionNo,questionText:prompt,result:'错误',textbookRefs:[page],topicRefs:[{status:'confirmed',topicId,sourceVersion:taxonomy.version}]};
 for(const questionKey of [sourceId+'-1',undefined]){
  question.textbookRefs=[page];
  const item={answerId:sourceId,questionKey,questionNo,ref,prompt,topicIds:[topicId],result:'错',textbookRefs:[page]};
  const reports=[{weekStart,citations:[ref],numbers:{evidence:[item],suggestion:{ref,topicId}}}];
  const deps={taxonomy,studentId:'student',resolveReportEvidence:(pointer,id)=>coaching.resolveReportEvidence(pointer,id,{reports,answers:{getPost:async()=>({reviewStatus:'confirmed',review:[question]})}})};
  const request={topicId,reportEvidence:{weekStart,ref,sourceId,...(questionKey?{questionKey}:{questionNo})}};
  const prepared=await buildPracticeContext(request,deps);
  assert.equal(prepared.weeklyEvidence.textbookRefs[0].bookId,page.bookId);
  question.textbookRefs=[{...page,relation:'related'}];
  await assert.rejects(buildPracticeContext(request,deps),{status:409});
  await assert.rejects(assertPracticeSourcesCurrent(prepared,deps),{status:409});
 }
});

test('legacy weekly suggestions resolve a numbered original and reject changed questions and corrected grades',async()=>{
 const topicId='cnm_p010',weekStart='2026-11-23',sourceId=randomUUID(),questionNo='2',ref='Q1',prompt='合成练习 2+3';
 const item={trainingId:sourceId,questionNo,ref,prompt,topicIds:[topicId],result:'错'};
 const report={weekStart,citations:[ref],numbers:{evidence:[item],suggestion:{ref,topicId}}};
 const pointer={weekStart,ref,sourceId,questionNo};
 const training={status:'approved',questions:[{topicId,prompt:'另一题'},{topicId,prompt}]};
 const deps={reports:[report],trainings:{get:async()=>training}};
 assert.equal((await coaching.resolveReportEvidence(pointer,topicId,deps)).prompt,prompt);
 await assert.rejects(coaching.resolveReportEvidence({...pointer,questionNo:'1'},topicId,deps),{status:409});
 training.questions.reverse();
 await assert.rejects(coaching.resolveReportEvidence(pointer,topicId,deps),{status:409});
 delete item.trainingId;item.answerId=sourceId;
 const question={questionNo,questionText:prompt,result:'错误',topicRefs:[{status:'confirmed',topicId,sourceVersion:require('../core/taxonomy.cjs').version}]};
 deps.answers={getPost:async()=>({reviewStatus:'confirmed',review:[question]})};
 assert.equal((await coaching.resolveReportEvidence(pointer,topicId,deps)).prompt,prompt);
 question.result='正确';await assert.rejects(coaching.resolveReportEvidence(pointer,topicId,deps),{status:409});
 question.result='错误';question.questionText='更换的试题';await assert.rejects(coaching.resolveReportEvidence(pointer,topicId,deps),{status:409});
});

test('hint excerpts use an attested method phrase and exclude neighboring solutions, other grades, unrelated pages and answer books',()=>{
 const topic=require('../core/taxonomy.cjs').getTopic('cnm_p010'),q={topicId:topic.id,prompt:'小明有两支笔又拿来三支，一共有几支？',answer:'5'};
 const page={bookId:'a'.repeat(64),pdfPage:12,title:'数学课本',subject:'数学',grade:topic.grade,kind:'textbook',topicIds:[topic.id],text:'用小棒画一画。例：2+3=5。'};
 assert.equal(coaching.hintMaterial(q,[{...page,kind:'answer'},{...page,kind:'workbook'},{...page,grade:6},{...page,topicIds:[]},{...page,text:'参考答案：画一画。'}]),null);
 const material=coaching.hintMaterial(q,[page]);
 assert.equal(material.ref.pdfPage,12);assert.equal(material.ref.bookId,page.bookId);assert.doesNotMatch(JSON.stringify(material),/2\+3|=5/);
 assert.match(coaching.hintPrompt(q,2,'',material),/本册相关讲解/);
});

test('new learning record kinds validate for storage and backup',()=>{
 const now=new Date().toISOString(),base={schemaVersion:1,id:randomUUID(),studentId:randomUUID(),createdAt:now,updatedAt:now};
 assert.ok(validateLearningRecord({...base,kind:'practice',trainingId:randomUUID(),items:{a:{hintLevel:1,attempts:[{result:'wrong',at:now,hintLevel:0,confidence:2}]}}}));
 assert.throws(()=>validateLearningRecord({...base,kind:'practice',trainingId:randomUUID(),items:{a:{hintLevel:5,attempts:[]}}}),/练习作答/);
 assert.ok(validateLearningRecord({...base,kind:'mastery',overrides:{cnm_p010:{state:'mastered'}}}));
 assert.throws(()=>validateLearningRecord({...base,kind:'mastery',overrides:{x:{state:'done'}}}),/掌握/);
 assert.ok(validateLearningRecord({...base,kind:'report',status:'draft',weekStart:'2026-11-23',numbers:{}}));
 assert.throws(()=>validateLearningRecord({...base,kind:'report',status:'sent',weekStart:'2026-11-23',numbers:{}}),/周报/);
});

async function approvedPractice(t){
 const {TenantRegistry}=require('../lib/tenant.cjs'),taxonomy=require('../core/taxonomy.cjs');
 const {buildPracticeContext}=require('../core/practice-context.cjs'),{prepareCheckedPractice}=require('../core/ai-practice-service.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'sun-web-coaching-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const registry=new TenantRegistry({root,key:randomBytes(32),accounts:{hasChild:()=>false},pdf:{}});
 const a=await registry.get(randomUUID()),b=await registry.get(randomUUID());
 const sa={id:randomUUID(),tenantId:a.id,studentId:a.initialStudentId,role:'parent',generation:0},sb={id:randomUUID(),tenantId:b.id,studentId:b.initialStudentId,role:'parent',generation:0};
 const context=await buildPracticeContext({topicId:'cnm_p010',mode:'ai',count:3,presentation:'symbolic'},{taxonomy,studentId:sa.studentId});
 const prepared=await prepareCheckedPractice({context},{complete:async input=>({text:JSON.stringify(input.phase==='audit'?require('../scripts/pi-fixture.cjs').practiceAudit(input.items):input.phase==='solve'?{solutions:input.items.map((q,i)=>({itemId:q.itemId,ambiguous:false,answer:String(i+2)}))}:{questions:[1,2,3].map(n=>({criterionIndexes:[0],answer:String(n+1),mathSpec:{kind:'add',initial:n,steps:[{op:'+',value:1}]}}))})})});
 const record=await a.rawTrainings.createChecked({...prepared,studentId:sa.studentId});
 await a.execute('training:set-status',[record.id,'approved'],{...sa,expected:{['training:'+record.id]:record._snapshot}});
 return {a,b,sa,sb,record:await a.rawTrainings.get(record.id)};
}

test('a parent can confirm a statistics-only weekly report while AI is unavailable',async t=>{
 const {a,sa,record}=await approvedPractice(t);
 const child={...sa,id:randomUUID(),role:'child'};
 const key=coaching.questionKeyOf(record,record.questions[0],0);
 await a.execute('practice:check',[{trainingId:record.id,questionKey:key,answer:record.questions[0].answer}],child);
 a.credentials=async()=>{throw new Error('AI offline');};
 const weekStart=coaching.weekStartOf(),input={weekStart,manual:true,expectedRevision:null,childMessage:'我看到你自己想出了办法。'};
 await assert.rejects(a.execute('report:draft',[{weekStart}],sa),/AI offline/);
 assert.equal((await a.execute('growth:get',[],child)).message,null);
 const confirmed=await a.execute('report:confirm',[input],sa);
 assert.equal(confirmed.numbers.independentCorrect,1);
 assert.equal(confirmed.status,'confirmed');
 assert.equal(confirmed.model,null);
 assert.equal(JSON.stringify(await a.execute('report:confirm',[input],sa)),JSON.stringify(confirmed));
 await assert.rejects(a.execute('report:confirm',[{...input,childMessage:'后来改的话'}],sa),{status:409});
 assert.equal((await a.execute('growth:get',[],child)).message.text,input.childMessage);
});

test('weekly confirmation rejects a newer draft and only one of two different confirmations can win',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'weekly-revision-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const learning=new LearningWorkspace(directory),studentId=randomUUID(),weekStart=coaching.weekStartOf();
 const first=await learning.saveReport(studentId,{weekStart,status:'draft',numbers:{},childMessage:'第一版'});
 const next=await learning.saveReport(studentId,{weekStart,status:'draft',numbers:{},childMessage:'第二版'});
 const confirm=(revision,childMessage)=>learning.saveReport(studentId,{weekStart,status:'confirmed',expectedRevision:revision,childMessage});
 await assert.rejects(confirm(first._revision,'旧草稿上的话'),{status:409});
 const results=await Promise.allSettled([confirm(next._revision,'确认的话'),confirm(next._revision,'另一个标签页的话')]);
 assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
 assert.equal(results.find(result=>result.status==='rejected').reason.status,409);
 assert.equal((await learning.reports(studentId))[0].childMessage,'确认的话');
});

test('child answers online, gets tiered hints without the answer, and the parent confirms the weekly report',async t=>{
 const {a,b,sa,sb,record}=await approvedPractice(t),{chatStream}=require('./pi-sse.cjs');
 const library=require('../lib/textbook-library.cjs'),topic=require('../core/taxonomy.cjs').getTopic('cnm_p010');
 const bytes=require('./pdf-fixture.cjs').makePdf('Addition practice'),book=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
 const bookDir=path.join(library.directoryFor(a.config.root),'books');
 await fs.mkdir(bookDir,{recursive:true});await fs.writeFile(path.join(bookDir,book+'.pdf'),bytes);
 const sql=library.openIndex(a.config.root,true);
 try{
  sql.prepare('INSERT INTO books(bookId,title,subject,grade,term,edition,kind,pageCount) VALUES(?,?,?,?,?,?,?,?)').run(book,'合成课本','数学',topic.grade,'上','测试版','textbook',1);
  const text=topic.name+'。画一画。例题解法：38+28=66。';
  sql.prepare('INSERT INTO pages(bookId,pdfPage,text,compact,textSource) VALUES(?,?,?,?,?)').run(book,1,text,library.normalize(text),'pdf');
 }finally{sql.close();}
 const child={...sa,id:randomUUID(),role:'child'};
 const key=coaching.questionKeyOf(record,record.questions[0],0),answer=String(record.questions[0].answer);
 const prompts=[];let reply='先看看题目里有哪两个数？';
 a.credentials=async()=>({baseUrl:'http://127.0.0.1/v1',model:'fixture',apiKey:'synthetic-key',allowInsecureHttp:true,fetchImpl:async(url,options)=>{const content=JSON.parse(options.body).messages[0].content;prompts.push(typeof content==='string'?content:JSON.stringify(content));return chatStream(reply);}});

 const state=await a.execute('practice:state',[{trainingId:record.id}],child);
 assert.equal(state.items[0].format,'number');assert.doesNotMatch(JSON.stringify(state),/"answer"/);
 await assert.rejects(b.execute('practice:check',[{trainingId:record.id,questionKey:key,answer}],sb));

 const wrong=await a.execute('practice:check',[{trainingId:record.id,questionKey:key,answer:'99',confidence:3}],child);
 assert.equal(wrong.result,'wrong');assert.equal(wrong.preview,false);assert.doesNotMatch(JSON.stringify(wrong),/参考|"answer"/);

 const hint1=await a.execute('practice:hint',[{trainingId:record.id,questionKey:key,problem:'不知道从哪开始'}],child);
 assert.equal(hint1.level,1);assert.equal(hint1.fallback,false);assert.match(prompts.at(-1),/第 1 级提示/);assert.doesNotMatch(prompts.at(-1),/mathSpec|proposedAnswer/);
 reply='答案是 '+answer+'。';
 const hint2=await a.execute('practice:hint',[{trainingId:record.id,questionKey:key}],child);
 assert.equal(hint2.level,2);assert.equal(hint2.fallback,true);assert.doesNotMatch(hint2.hint,new RegExp('答案是'));
 reply='换一组物品，画一画，再想想两幅图有什么相同的地方？';
 const hint3=await a.execute('practice:hint',[{trainingId:record.id,questionKey:key,textbookRef:{bookId:'b'.repeat(64),title:'伪造答案',pdfPage:72}}],child);
 assert.equal(hint3.level,3);assert.equal(hint3.hints.at(-1).bookTitle,'合成课本');assert.equal(hint3.hints.at(-1).pdfPage,1);
 assert.match(prompts.at(-1),/本册相关讲解中的方法用语：画一画/);assert.doesNotMatch(prompts.at(-1),/伪造答案|38\+28|=66/);
 assert.doesNotMatch(JSON.stringify(hint3),/38\+28|伪造答案|bookId/);
 const hintCalls=prompts.length;
 await assert.rejects(a.execute('practice:hint',[{trainingId:record.id,questionKey:key}],child),{status:409});
 assert.equal(prompts.length,hintCalls);

 const right=await a.execute('practice:check',[{trainingId:record.id,questionKey:key,answer,confidence:2}],child);
 assert.equal(right.result,'correct');assert.match(right.message,/提示/);assert.equal(right.attempts.at(-1).hintLevel,3);
 await assert.rejects(a.execute('practice:check',[{trainingId:record.id,questionKey:key,answer}],child),{status:409});

 reply='你为什么先从大的数开始数？还有别的方法吗？';
 const explained=await a.execute('practice:explain',[{trainingId:record.id,questionKey:key,explanation:'我先数大的再接着数',hintCheck:'我自己又数了一遍，提示没有说错'}],child);
 assert.equal(explained.followUp,'你为什么先从大的数开始数？');assert.equal(explained.hintCheck,'我自己又数了一遍，提示没有说错');

 const key2=coaching.questionKeyOf(record,record.questions[1],1);
 assert.equal((await a.execute('practice:check',[{trainingId:record.id,questionKey:key2,answer:String(record.questions[1].answer)}],child)).message,'做对了！你是自己想出来的。');
 const preview=await a.execute('practice:check',[{trainingId:record.id,questionKey:key2,answer:'0'}],sa);assert.equal(preview.preview,true);

 let childGrowth=await a.execute('growth:get',[],child);
 assert.equal(childGrowth.streak,1);assert.equal(childGrowth.independentCorrect,1);assert.equal(childGrowth.message,null);
 assert.doesNotMatch(JSON.stringify(childGrowth),/accuracy|正确率|assistedCorrect|events/);
 const parentGrowth=await a.execute('growth:get',[],sa);
 assert.equal(parentGrowth.assistedCorrect,1);assert.equal(parentGrowth.practiceWrong,1);assert.equal(parentGrowth.events,undefined);

 for(const channel of ['mastery:set','report:draft','report:confirm'])await assert.rejects(a.execute(channel,[{topicId:'cnm_p010',state:'mastered'}],child),{status:403});
 const mastered=await a.execute('mastery:set',[{topicId:'cnm_p010',state:'mastered'}],sa);
 assert.equal(mastered.topics.find(item=>item.topicId==='cnm_p010').state,'mastered');

 reply=JSON.stringify({observations:[{refs:['Q1']},{refs:['Q2']}],childMessage:'你愿意把想法讲出来，还自己检查了提示，真用心！',suggestion:{topicId:'cnm_p010',ref:'Q1'}});
 const draft=await a.execute('report:draft',[{}],sa);
 assert.equal(draft.status,'draft');assert.equal(draft.numbers.assistedCorrect,1);assert.match(prompts.at(-1),/不能改写/);
 assert.equal(draft.numbers.practiceAttempts,2);assert.equal(draft.numbers.suggestion.topicId,'cnm_p010');
 assert.deepEqual(draft.numbers.evidence[0].textbookRefs.map(p=>[p.bookId,p.pdfPage,p.relation]),[[book,1,'related']]);
 const request={topicId:topic.id,count:3,mode:'bank',review:true,reportEvidence:{weekStart:draft.weekStart,ref:'Q1',sourceId:record.id,questionKey:key}};
 const targeted=await a.execute('training:prepare-checked',[request],sa);
 assert.equal(targeted.context.weeklyEvidence.prompt,record.questions[0].prompt);
 assert.equal(targeted.context.weeklyEvidence.textbookRefs[0].bookId,book);
 const savedPractice=await a.learning.practiceFor(sa.studentId,record.id),withoutHintRefs=structuredClone(savedPractice);
 for(const hint of withoutHintRefs.items[key].hints)delete hint.textbookRef;
 await a.learning.write(withoutHintRefs);
 await assert.rejects(a.execute('training:prepare-checked',[request],sa),{status:409});
 await a.learning.write(savedPractice);
 await assert.rejects(a.execute('training:prepare-checked',[{...request,reportEvidence:{...request.reportEvidence,ref:'Q2'}}],sa));
 assert.equal((await a.execute('growth:get',[],child)).message,null);
 const confirmed=await a.execute('report:confirm',[{weekStart:draft.weekStart,childMessage:'你把想法讲给 AI 听，还自己检查了一遍，妈妈看到了！'}],sa);
 assert.equal(confirmed.status,'confirmed');
 await assert.rejects(a.execute('report:draft',[{weekStart:draft.weekStart}],sa),{status:409});
 childGrowth=await a.execute('growth:get',[],child);
 assert.match(childGrowth.message.text,/妈妈看到了/);

 assert.equal((await a.execute('training:list',[],child))[0].questions[0].answer,'请完成后与家长核对');
 const key3=coaching.questionKeyOf(record,record.questions[2],2);
 await a.execute('practice:skip',[{trainingId:record.id,questionKey:key3}],child);
 const skipped=(await a.execute('practice:state',[{trainingId:record.id}],child)).progress;
 assert.equal(skipped.skipped,1);assert.equal(skipped.resumeIndex,2);assert.equal(skipped.status,'in_progress');
 assert.deepEqual((await a.execute('training:list',[],sa)).find(row=>row.id===record.id).progress,skipped);
 await a.execute('practice:check',[{trainingId:record.id,questionKey:key3,answer:record.questions[2].answer}],child);
 const finished=(await a.execute('training:list',[],child))[0].progress;
 assert.equal(finished.complete,true);assert.equal(finished.childTodo,false);assert.equal(finished.skipped,0);
 assert.equal(finished.independent,2);assert.equal(finished.assisted,1);
 assert.deepEqual((await a.execute('practice:state',[{trainingId:record.id}],sa)).progress,finished);

 const backup=await a.backup();t.after(()=>fs.rm(backup.cleanupDirectory,{recursive:true,force:true}));
 await a.execute('backup:restore',[{confirmed:true,base64:(await fs.readFile(backup.filePath)).toString('base64')}],sa);
 const restored=await a.execute('growth:get',[],sa);
 assert.equal(restored.assistedCorrect,1);assert.equal(restored.reports[0].status,'confirmed');
});
