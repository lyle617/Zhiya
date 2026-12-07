const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{randomUUID,randomBytes}=require('node:crypto');
const {TenantRegistry}=require('../lib/tenant.cjs');
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'sun-web-tenants-'));const registry=new TenantRegistry({root,key:randomBytes(32),accounts:{hasChild:()=>false},pdf:{}});t.after(()=>fs.rm(root,{recursive:true,force:true}));const a=await registry.get(randomUUID()),b=await registry.get(randomUUID());const session=tenant=>({id:randomUUID(),tenantId:tenant.id,studentId:tenant.initialStudentId,role:'parent',generation:0});return {registry,a,b,sa:session(a),sb:session(b)};}
const image={mime:'image/png',base64:Buffer.from('image').toString('base64'),width:2,height:2};
test('child diagnosis views and coach replies project legacy source snapshots',async t=>{
 const {a,sa}=await fixture(t),child={...sa,role:'child'};
 const snapshot={title:'作业',questionText:'数一数',pageCount:1,textbookRefs:[{bookId:'hidden-answer-book',pdfPage:4}],correctAnswer:'private-key'};
 const diagnosis=await a.learning.start(sa.studentId,{topicIds:['cnm_p001'],origin:{answerId:randomUUID(),questionNo:'1',sourceSnapshot:snapshot}});
 const options={baseUrl:'http://127.0.0.1/v1',model:'fixture',apiKey:'synthetic-key',allowInsecureHttp:true};
 a.credentials=async()=>({...options,fetchImpl:async()=>require('./pi-sse.cjs').chatStream('可以先看看第一个数。')});
 a.config.pdf.rasterizeFigure=async()=>({base64:'AA==',mime:'image/png'});
 const list=await a.execute('learning:list',[],child);
 const single=await a.execute('learning:get',[diagnosis.id],child);
 const help=await a.execute('learning:coach',[{diagnosisId:diagnosis.id,questionKey:diagnosis.question.questionId,prompt:'怎么想？'}],child);
 for(const result of [list[0],single,help.diagnosis])assert.deepEqual(result.origin.sourceSnapshot,{title:'作业',questionText:'数一数',pageCount:1});
});
test('two tenants cannot list read mutate or stream each others paper and answer data',async t=>{const {a,b,sa,sb}=await fixture(t);const paper=await a.execute('posts:create',[{title:'家庭甲私有',images:[image],tenantId:b.id,studentId:sb.studentId}],sa);assert.equal(paper.post.studentId,sa.studentId);assert.equal((await b.execute('posts:list',[],sb)).length,0);await assert.rejects(b.execute('posts:get',[paper.post.id],sb));await assert.rejects(b.media(paper.post.id,paper.post.pageOrder[0],sb));const edited=await a.execute('posts:rename',[paper.post.id,'新标题'],{...sa,expected:{['posts:'+paper.post.id]:paper.post._snapshot}});assert.equal(edited.title,'新标题');await assert.rejects(a.execute('posts:rename',[paper.post.id,'旧编辑'],{...sa,expected:{['posts:'+paper.post.id]:paper.post._snapshot}}),{status:409});});
test('child cannot choose siblings or execute parent mutations inside a tenant',async t=>{const {a,sa}=await fixture(t);const child={...sa,id:randomUUID(),role:'child'};await assert.rejects(a.execute('ai:save-settings',[{}],child),{status:403});await assert.rejects(a.execute('students:create',['sibling'],child),{status:403});const submitted=await a.execute('answers:create',[{title:'孩子提交',images:[image]}],child);assert.equal(submitted.post.studentId,child.studentId);assert.equal((await a.execute('answers:list',[],sa)).length,1);});
test('concurrent creation of a tenants service reuses the same initialized stores',async t=>{const {registry,a}=await fixture(t);const [x,y]=await Promise.all([registry.get(a.id),registry.get(a.id)]);assert.equal(x,y);assert.equal((await x.rawStudents.list()).length,1);});
test('Pi topic matching respects tenant and child boundaries and rejects results after concurrent review edits',async t=>{
 const {a,b,sa,sb}=await fixture(t),{chatStream}=require('./pi-sse.cjs');
 const created=await a.execute('answers:create',[{title:'关联测试',images:[image],subject:'数学'}],sa);let record=await a.execute('answers:save-review',[created.post.id,[{questionNo:'1',result:'错误',errorType:'计算',knowledgePoints:['加法']}],true],{...sa,expected:{['answers:'+created.post.id]:created.post._snapshot}});
 const input={answerId:record.id,questionNo:'1',expectedRevision:record.reviewRevision};let requests=0,entered,release;const started=new Promise(r=>entered=r),gate=new Promise(r=>release=r);
 a.credentials=async()=>({baseUrl:'http://127.0.0.1/v1',model:'fixture',apiKey:'fixture-key',allowInsecureHttp:true,fetchImpl:async()=>{requests++;entered();await gate;return chatStream('{"topicIds":["cnm_p006"],"reason":"5以内加法"}');}});
 await assert.rejects(b.execute('learning:suggest-topics',[input],sb));await assert.rejects(a.execute('learning:suggest-topics',[input],{...sa,role:'child'}),{status:403});assert.equal(requests,0);
 const pending=a.execute('learning:suggest-topics',[input],sa);const rejected=assert.rejects(pending,{status:409});await started;
 record=await a.execute('answers:save-review',[record.id,[{questionNo:'1',result:'正确',knowledgePoints:['已人工修改']}],true],{...sa,expected:{['answers:'+record.id]:record._snapshot}});release();await rejected;
 const current=await a.execute('answers:get',[record.id],sa);assert.equal(current.review[0].result,'正确');assert.equal(current.review[0].topicRefs.length,0);
});
test('restore invalidates a child write queued against the previous student roster',async t=>{
 const {a,b,sa}=await fixture(t),backup=await b.backup();t.after(()=>fs.rm(backup.cleanupDirectory,{recursive:true,force:true}));
 const input={confirmed:true,base64:(await fs.readFile(backup.filePath)).toString('base64')};
 const original=a.locked.bind(a);let entered,release;const started=new Promise(r=>entered=r),held=new Promise(r=>release=r);
 a.locked=async task=>{entered();await held;return original(task);};
 const restore=a.execute('backup:restore',[input],sa);await started;
 const queued=a.execute('answers:create',[{title:'旧学生请求',images:[image]}],{...sa,role:'child'});
 // Let execute pass its asynchronous roster read before releasing the restore.
 await new Promise(r=>setImmediate(r));release();await restore;
 await assert.rejects(queued,/学生|资料|恢复/);
 assert.equal((await a.rawAnswers.listPosts()).length,0);
});

test('checked practice and cause confirmation RPCs enforce parent permissions and source ownership',async t=>{
 const {a,b,sa,sb}=await fixture(t);
 await assert.rejects(a.execute('training:prepare-checked',[{topicId:'cnm_p010',mode:'bank',count:5}],{...sa,role:'child'}),{status:403});
 const prepared=await a.execute('training:prepare-checked',[{topicId:'cnm_p010',mode:'bank',count:5}],sa);
 assert.equal(prepared.schemaVersion,3);assert.equal(prepared.questions.length,4);assert.equal(prepared.actualCount,4);assert.equal(prepared.quality.state,'needs_review');
 await assert.rejects(a.execute('training:set-status',[prepared.id,'approved'],{...sa,expected:{['training:'+prepared.id]:prepared._snapshot}}),/核对|检查/);
 await assert.rejects(b.execute('training:recheck',[prepared.id,prepared._snapshot],sb));
 await assert.rejects(a.execute('learning:confirm-cause',[{}],{...sa,role:'child'}),{status:403});
});

test('real Pi adapter checked preparation publishes safe records and strips child-only hidden solutions',async t=>{
 const {a,sa}=await fixture(t),{chatStream}=require('./pi-sse.cjs');
 const candidates=[1,2,3].map(n=>({criterionIndexes:[0],answer:String(n+1),mathSpec:{kind:'add',initial:n,steps:[{op:'+',value:1}]}}));
 a.credentials=async()=>({baseUrl:'http://127.0.0.1/v1',model:'gpt-6.1-sol',apiKey:'synthetic-key',allowInsecureHttp:true,fetchImpl:async(url,options)=>{
  const content=JSON.parse(options.body).messages[0].content;
  if(content.startsWith('验收即将给学生使用'))return chatStream(JSON.stringify(require('../scripts/pi-fixture.cjs').practiceAudit(JSON.parse(content.split('验收题目：')[1]))));
  if(content.startsWith('独立解答')){assert.doesNotMatch(content,/mathSpec|proposedAnswer|referenceAnswer/);const items=JSON.parse(content.split('题目：')[1]);return chatStream(JSON.stringify({solutions:items.map((q,i)=>({itemId:q.itemId,ambiguous:false,answer:String(i+2)}))}));}
  return chatStream(JSON.stringify({questions:candidates}));
 }});
 const r=await a.execute('training:prepare-checked',[{topicId:'cnm_p010',mode:'ai',count:3,presentation:'symbolic'}],sa);assert.equal(r.quality.state,'passed');assert.equal(r.questions[0].origin.model,'gpt-6.1-sol');
 const approved=await a.execute('training:set-status',[r.id,'approved'],{...sa,expected:{['training:'+r.id]:r._snapshot}});assert.equal(approved.status,'approved');
 const child=await a.execute('training:list',[],{...sa,role:'child'});assert.equal(child.length,1);assert.equal(child[0].questions[0].answer,'请完成后与家长核对');assert.doesNotMatch(JSON.stringify(child),/mathSpec|proposedAnswer|qualitySignature|referenceAnswer|"context"/);
 a.config.accounts.automationSettings=()=>({practice:true});
 const automatic=await a.execute('training:prepare-checked',[{topicId:'cnm_p010',mode:'ai',count:3,presentation:'symbolic'}],sa);
 assert.equal(automatic.status,'approved');assert.equal(automatic.quality.state,'passed');
 const incomplete=await a.execute('training:prepare-checked',[{topicId:'cnm_p010',mode:'bank',count:5}],sa);
 assert.equal(incomplete.status,'draft');
 assert.equal((await a.execute('training:list',[],{...sa,role:'child'})).some(row=>row.id===incomplete.id),false);
});
test('confirmed source changes while Pi is working cannot commit a stale checked draft',async t=>{
 const {a,sa}=await fixture(t),{chatStream}=require('./pi-sse.cjs'),taxonomy=require('../core/taxonomy.cjs');
 a.config.pdf.zoomReviewPage=async()=>({mime:'image/png',base64:image.base64});
 const p=await a.execute('answers:create',[{title:'合成错因',subject:'数学',images:[image]}],sa);
 let answer=await a.execute('answers:save-review',[p.post.id,[{questionNo:'1',result:'错误',errorType:'计算',knowledgePoints:['10以内加法'],studentAnswer:'4',correctAnswer:'3',solutionSummary:'1+2=3',topicRefs:[{topicId:'cnm_p010',sourceVersion:taxonomy.version,status:'confirmed'}]}],true],{...sa,expected:{['answers:'+p.post.id]:p.post._snapshot}});
 answer=await a.execute('learning:confirm-cause',[{answerId:answer.id,questionNo:'1',reviewRevision:answer.reviewRevision,errorType:'计算',note:'把两个数量合并时多算了一个',legacyReadableChecked:true,legacyReferenceChecked:true}],{...sa,expected:{['answers:'+answer.id]:answer._snapshot}});
 let enter,release;const started=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
 a.credentials=async()=>({baseUrl:'http://127.0.0.1/v1',model:'gpt-6.1-sol',apiKey:'synthetic-key',allowInsecureHttp:true,fetchImpl:async(url,options)=>{
  const message=JSON.parse(options.body).messages[0].content;
  const content=typeof message==='string'?message:message[0].text;
  if(content.startsWith('独立解答')){enter();await gate;const items=JSON.parse(content.split('题目：')[1]);return chatStream(JSON.stringify({solutions:items.map((q,i)=>({itemId:q.itemId,ambiguous:false,answer:String(i+2)}))}));}
  if(content.includes('学习上下文：'))assert.ok(message.some(part=>part.type==='image_url'));
  return chatStream(JSON.stringify({questions:[1,2,3].map(n=>({criterionIndexes:[0],answer:String(n+1),mathSpec:{kind:'add',initial:n,steps:[{op:'+',value:1}]}}))}));
 }});
 const pending=a.execute('training:prepare-checked',[{topicId:'cnm_p010',mode:'ai',count:3,presentation:'symbolic',causeRefs:[{answerId:answer.id,questionNo:'1',reviewRevision:answer.reviewRevision}]}],sa),rejected=assert.rejects(pending,e=>e.status===409);
 await started;
 await assert.rejects(a.execute('training:prepare-checked',[{topicId:'cnm_p010',mode:'bank',count:3}],sa),e=>e.status===429);
 await a.execute('answers:save-review',[answer.id,[{...answer.review[0],studentAnswer:'changed'}],true],{...sa,expected:{['answers:'+answer.id]:answer._snapshot}});release();await rejected;
 assert.equal((await a.rawTrainings.list()).length,0);
});

test('listing a restored or tampered report exposes invalid integrity without trusting its claimed passed state',async t=>{
 const {a,sa}=await fixture(t),r=await a.execute('training:prepare-checked',[{topicId:'cnm_p010',mode:'bank',count:5}],sa);
 const rows=await a.rawTrainings.readAll();rows[0].quality.state='passed';await a.rawTrainings.writeAll(rows);
 const list=await a.execute('training:list',[],sa);assert.equal(list[0].qualityIntegrity,false);
 await assert.rejects(a.execute('training:set-status',[r.id,'approved'],{...sa,expected:{['training:'+r.id]:list[0]._snapshot}}),/检查|核对/);
});

test('an unconfigured Web Pi service directs families to the administrator instead of unavailable browser key settings',async t=>{
 const {a,sa}=await fixture(t),r=await a.execute('training:prepare-checked',[{topicId:'cnm_p013',mode:'bank',count:3}],sa);
 const failures=r.quality.items.flatMap(i=>i.checks).filter(c=>c.name==='independent');assert.ok(failures.length);assert.ok(failures.every(c=>c.reason.includes('服务管理员')));assert.ok(failures.every(c=>!c.reason.includes('应用设置')));
});

test('Pi help for a visual practice sends the actual diagram without stored answers or mathSpec',async t=>{
 const {a,sa}=await fixture(t),{chatStream}=require('./pi-sse.cjs'),{PdfService}=require('../lib/pdf.cjs'),taxonomy=require('../core/taxonomy.cjs');
 const {buildPracticeContext}=require('../core/practice-context.cjs'),{prepareCheckedPractice}=require('../core/ai-practice-service.cjs');
 const pdf=new PdfService();t.after(()=>pdf.close());a.config.pdf=pdf;
 const context=await buildPracticeContext({topicId:'cnm_p001',mode:'ai',count:3},{taxonomy,studentId:sa.studentId});
 const prepared=await prepareCheckedPractice({context},{rasterizeFigure:s=>pdf.rasterizeFigure(s),complete:async input=>({text:JSON.stringify(input.phase==='audit'?require('../scripts/pi-fixture.cjs').practiceAudit(input.items):input.phase==='solve'?{solutions:input.items.map(q=>({itemId:q.itemId,ambiguous:false,answer:String((q.figure.match(/<circle/g)||[]).length)}))}:{questions:[1,2,3].map(n=>({criterionIndexes:[0],answer:String(n),mathSpec:{kind:'count',objects:Array.from({length:n},(_,i)=>'obj'+i)}}))})})});
 const record=await a.rawTrainings.createChecked({...prepared,studentId:sa.studentId});await a.execute('training:set-status',[record.id,'approved'],{...sa,expected:{['training:'+record.id]:record._snapshot}});
 a.credentials=async()=>({baseUrl:'http://127.0.0.1/v1',model:'gpt-6.1-sol',apiKey:'synthetic-key',allowInsecureHttp:true,fetchImpl:async(url,options)=>{
  const parts=JSON.parse(options.body).messages[0].content;assert.ok(Array.isArray(parts));const image=parts.find(p=>p.type==='image_url');assert.ok(image);const bytes=Buffer.from(image.image_url.url.split(',')[1],'base64');assert.equal(bytes.subarray(1,4).toString(),'PNG');assert.ok(bytes.readUInt32BE(16)>100);
  const text=parts.filter(p=>p.type==='text').map(p=>p.text).join('');assert.doesNotMatch(text,/mathSpec|proposedAnswer|correctAnswer/);assert.match(text,/题干配图/);
  return chatStream('用手指逐个点数，再从另一端检查，留意有没有重复或漏掉。');
 }});
 const help=await a.execute('learning:coach',[{trainingId:record.id,questionKey:record.id+':0',problem:'看图数数时担心漏掉',prompt:'请给一个核验方法，不直接告诉答案'}],{...sa,role:'child'});
 assert.equal(help.visualInput,true);assert.match(help.advice,/检查/);
});

test('a tier-three hint includes each picture-only choice as a labeled PNG',async t=>{
 const {a,sa}=await fixture(t),{PdfService}=require('../lib/pdf.cjs');
 const pdf=new PdfService();t.after(()=>pdf.close());a.config.pdf=pdf;
 const q=require('../core/taxonomy.cjs').eligibleQuestions.find(q=>q.id==='cnm_p014_q1');
 assert.ok(!q.figure&&q.hideChoiceText);
 const record={id:randomUUID(),studentId:sa.studentId,status:'approved',createdAt:new Date().toISOString(),questions:[{...q,itemId:randomUUID()}]};
 await a.rawTrainings.writeAll([record]);
 const key=require('../core/practice-coaching.cjs').questionKeyOf(record,record.questions[0],0);
 let sent;
 a.credentials=async()=>({baseUrl:'http://127.0.0.1/v1',model:'fixture',apiKey:'fixture',allowInsecureHttp:true,fetchImpl:async(url,opts)=>{
  sent=JSON.parse(opts.body).messages[0].content;
  return require('./pi-sse.cjs').chatStream('用手比一比每幅图的面。');
 }});
 await a.execute('practice:hint',[{trainingId:record.id,questionKey:key,level:3}],{...sa,role:'child'});
 for(const i of q.choices.keys()){
  const label=require('../public/shared/knowledge-render.js').choiceLabel(q,i);
  assert.equal(sent[1+i*2].text,'选项 '+label+' 配图');
  assert.equal(Buffer.from(sent[2+i*2].image_url.url.split(',')[1],'base64').subarray(1,4).toString(),'PNG');
 }
});

test('real backup restore cannot promote a blocked draft or a schema-downgraded record to child-visible publication',async t=>{
 const {a,sa}=await fixture(t),r=await a.execute('training:save',[{topic:'合成待核对题',questions:[{prompt:'1+1等于几',answer:'3'}]}],sa);
 const rows=await a.rawTrainings.readAll(),blocked=rows.find(x=>x.id===r.id);blocked.quality.state='blocked';blocked.quality.items[0].checks.push({name:'arithmetic',status:'fail',scope:'已知错误答案'});a.rawTrainings.sign(blocked);
 for(const schemaVersion of [3,2]){
  await a.rawTrainings.writeAll([{...blocked,schemaVersion,status:'approved'}]);const backup=await a.backup();
  try{await a.execute('backup:restore',[{confirmed:true,base64:(await fs.readFile(backup.filePath)).toString('base64')}],sa);}finally{await fs.rm(backup.cleanupDirectory,{recursive:true,force:true});}
  assert.deepEqual(await a.execute('training:list',[],{...sa,role:'child'}),[]);
  await assert.rejects(a.execute('training:export-pdf',[r.id,false],{...sa,role:'child'}),e=>e.status===403);
  const restored=(await a.execute('training:list',[],sa))[0];assert.equal(restored.status,'draft');
  await assert.rejects(a.execute('training:set-status',[r.id,'approved'],{...sa,expected:{['training:'+r.id]:restored._snapshot}}),/检查|核对|错误/);
 }
});

test('rechecking rebuilds current prerequisite evidence while preserving the existing questions',async t=>{
 const {a,sa}=await fixture(t),r=await a.execute('training:prepare-checked',[{topicId:'cnm_p013',mode:'bank',count:3}],sa);
 assert.equal(r.context.prerequisites.find(p=>p.topicId==='cnm_p012').state,'unknown');
 let diagnosis=await a.learning.start(sa.studentId,{topicIds:['cnm_p012']});
 for(let i=0;i<8&&diagnosis.question;i++){
  const target=diagnosis.question.topicId==='cnm_p012';
  diagnosis=await a.learning.answer(sa.studentId,diagnosis.id,{questionId:diagnosis.question.questionId,text:target?'合成错误答案':'',selfVerdict:target?'wrong':'skip'});
  if(target&&diagnosis.evidence.cnm_p012.source==='direct')break;
 }
 assert.equal(diagnosis.evidence.cnm_p012.source,'direct');
 const checked=await a.execute('training:recheck',[r.id,r._snapshot],sa);
 assert.notEqual(checked.context.contextHash,r.context.contextHash);
 assert.equal(checked.context.prerequisites.find(p=>p.topicId==='cnm_p012').evidenceSource,'direct');
 assert.deepEqual(checked.questions.map(q=>q.itemId),r.questions.map(q=>q.itemId));
});

async function correctionFixture(t, {topicId='cnm_p010', exhaustBank=false, correctAnswer='5', questionText='2+3 ='}={}) {
 const {a,sa}=await fixture(t), child={...sa,role:'child'}, taxonomy=require('../core/taxonomy.cjs');
 a.config.accounts.automationSettings=()=>({practice:true});
 const {post}=await a.execute('answers:create',[{title:'自动订正测试',subject:'数学',images:[image]}],child);
 const question={questionNo:'1',questionText,correctAnswer,studentAnswer:'11',result:'错误',errorType:'计算',
  topicRefs:[{topicId,status:'confirmed',sourceVersion:taxonomy.version}]};
 const seen=exhaustBank?taxonomy.selfStudyQuestions.filter(q=>q.topicId===topicId).map((q,i)=>({
  questionNo:String(i+2),result:'正确',questionText:q.prompt,studentAnswer:q.answer,correctAnswer:q.answer})): [];
 const report=await a.execute('answers:save-review',[post.id,[question,...seen],true],{...sa,expected:{['answers:'+post.id]:post._snapshot}});
 const act=async(action,text,version)=> (await a.execute('answers:correct-question',[report.id,{questionIndex:0,questionNo:'1',reviewRevision:report.reviewRevision,version,action,text}],child)).review[0].childCorrection;
 return {a,sa,child,report,act,taxonomy};
}

test('adaptive correction validates the original, retries safely, reserves one unseen audited question and stops when solved', async t=>{
 const {a,sa,child,report,act,taxonomy}=await correctionFixture(t);
 a.credentials=async()=>{throw new Error('a bank question should not call the model');};
 const retry=await act('submit','7',0);
 assert.equal(retry.stage,'retry');assert.equal(retry.originalMistakes,1);
 assert.deepEqual(await act('submit','7',0),retry);
 await assert.rejects(act('finish','7',1),{status:409});
 assert.equal((await act('submit','10/2',1)).stage,'ready');
 const [first,replay]=await Promise.all([act('prepare-followup','',2),act('prepare-followup','',2)]);
 assert.deepEqual(first,replay);assert.equal(first.stage,'followup');assert.equal(first.followUp.source,'bank');
 const q=taxonomy.selfStudyQuestions.find(item=>item.id===first.followUp.questionId);
 assert.equal(first.followUp.prompt,q.prompt);assert.equal(q.topicId,'cnm_p010');
 assert.equal(first.followUp.answer,undefined);
 const read=await a.execute('answers:get',[report.id],child);
 assert.equal(read.followUpKeys,undefined);assert.deepEqual(read.review[0].childCorrection,first);
 assert.equal((await act('answer-followup',q.answer,first.version)).stage,'done');
 await assert.rejects(act('prepare-followup','',first.version+1),{status:409});
 const finished=await a.execute('answers:get',[report.id],sa);
 assert.equal(finished.review[0].result,'错误');assert.equal(finished.review[0].mastered,false);
 const growth=await a.execute('growth:get',[],sa);
 assert.equal(growth.independentCorrect,1);
 const evidence=growth.weekly.evidence.find(e=>e.source==='追练');
 assert.equal(evidence.prompt,q.prompt);assert.equal(evidence.answerId,report.id);assert.equal(evidence.assisted,false);
});

test('uncertain original or two failed correction attempts go to parent and cannot be self certified',async t=>{
 for(const {args,steps} of [
  {args:{correctAnswer:'99'},steps:['5']},
  {args:{questionText:'写出计算过程：2+3'},steps:['5']},
  {args:{},steps:['7','7']}
 ]){
  const {act}=await correctionFixture(t,args);
  let state;
  for(const [version,answer] of steps.entries())state=await act('submit',answer,version);
  assert.equal(state.stage,'parent');assert.ok(state.parentReason);assert.equal(state.checked,false);
  await assert.rejects(act('finish',state.text,state.version),{status:409});
 }
});

test('exhausted audited bank uses at most three model calls and publishes only the independently verified follow-up',async t=>{
 for(const agrees of [true,false]){
  const {a,act}=await correctionFixture(t,{exhaustBank:true});
  let calls=0;
  a.config.pdf.rasterizeFigure=async()=>({base64:image.base64,mime:'image/png'});
  a.credentials=async()=>({baseUrl:'http://127.0.0.1/v1',model:'fixture',apiKey:'fixture-key',allowInsecureHttp:true,
   fetchImpl:async(url,options)=>{
    calls++;
    const message=JSON.parse(options.body).messages[0].content, content=typeof message==='string'?message:message[0].text;
    const {chatStream}=require('./pi-sse.cjs');
    if(content.startsWith('独立解答')){
     assert.doesNotMatch(content,/referenceAnswer|proposedAnswer|mathSpec/);
     const items=JSON.parse(content.split('题目：')[1]);
     return chatStream(JSON.stringify({solutions:items.map(q=>({itemId:q.itemId,ambiguous:false,answer:agrees?'7':'6'}))}));
    }
    if(content.startsWith('验收即将给学生使用'))return chatStream(JSON.stringify(require('../scripts/pi-fixture.cjs').practiceAudit(JSON.parse(content.split('验收题目：')[1]))));
    return chatStream(JSON.stringify({questions:[{criterionIndexes:[0],answer:'7',mathSpec:{kind:'add',initial:3,steps:[{op:'+',value:4}],representation:'symbolic'}}]}));
   }});
  assert.equal((await act('submit','5',0)).stage,'ready');
  const state=await act('prepare-followup','',1);
  assert.ok(calls>=2&&calls<=3, String(calls));
  if(agrees){
   assert.equal(state.stage,'followup');assert.equal(state.followUp.source,'ai');
   assert.equal((await act('answer-followup','1',2)).stage,'followup');
   assert.equal((await act('answer-followup','2',3)).stage,'parent');
  }else{assert.equal(state.stage,'parent');assert.equal(state.followUp,undefined);}
 }
});

test('disabling practice before a pending follow-up prevents new work',async t=>{
 const {a,act}=await correctionFixture(t,{exhaustBank:true});
 await act('submit','5',0);
 a.config.accounts.automationSettings=()=>({practice:false});
 let calls=0;a.credentials=async()=>{calls++;throw new Error('disabled');};
 assert.equal((await act('prepare-followup','',1)).stage,'done');assert.equal(calls,0);
});
