const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {startWebServer}=require('../server.cjs');
async function fixture(t,options={}){const root=await fs.mkdtemp(path.join(os.tmpdir(),'sun-web-http-'));const server=await startWebServer({dataDir:root,host:'127.0.0.1',port:0,pdf:{close:async()=>{}},...options});t.after(async()=>{await server.close();await fs.rm(root,{recursive:true,force:true});});return {server,base:server.url};}
async function post(f,route,body,session){return fetch(f.base+route,{method:'POST',headers:{origin:f.base,'content-type':'application/json',...(session?{cookie:session.cookie,'x-csrf-token':session.csrf}:{})},body:JSON.stringify(body)});}
async function register(f,username){assert.equal((await post(f,'/api/register',{username,password:'test-strong-123',name:username,familyName:username+'家庭'})).status,201);const response=await post(f,'/api/login',{username,password:'test-strong-123'});assert.equal(response.status,200);return {cookie:response.headers.get('set-cookie').split(';')[0],...(await response.json())};}
async function rpc(f,s,channel,args=[],expected={}){return post(f,'/api/rpc',{channel,args,expected,generation:s.generation},s);}
async function readSession(f,s){
 const response=await fetch(f.base+'/api/session',{headers:{cookie:s.cookie}});
 assert.equal(response.status,200);
 return response.json();
}
test('parents can set the primary maths curriculum on an existing student', async t => {
 const f=await fixture(t), owner=await register(f,'curriculum.parent');
 const {students:[student]}=await readSession(f,owner);
 const snapshot={['students:'+student.id]:student._snapshot};
 const invalid=await rpc(f,owner,'students:rename',[student.id,student.name,'male',null,{grade:7,term:'上',edition:'人教版'}],snapshot);
 assert.equal(invalid.status,400);
 const curriculum={grade:6,term:'下',edition:'人教版'};
 const edited=await rpc(f,owner,'students:rename',[student.id,student.name,'male',null,curriculum],snapshot);
 assert.equal(edited.status,200);
 assert.deepEqual((await readSession(f,owner)).students[0].curriculum,curriculum);
});
test('a parent can rebind a child to a student in the same family and revoke the old login',async t=>{
 const f=await fixture(t);
 const parent=await register(f,'rebind.parent'), other=await register(f,'rebind.other');
 const source=(await readSession(f,parent)).studentId;
 const foreign=(await readSession(f,other)).studentId;
 const created=await rpc(f,parent,'students:create',['转入学生']);
 assert.equal(created.status,200);
 const destination=(await created.json()).result.id;
 const password='rebind-child-123';
 const member=await post(f,'/api/members',{action:'create',role:'child',username:'rebind.child',name:'孩子',password,studentId:source},parent);
 assert.equal(member.status,201);
 const {id}=await member.json();
 const childLogin=async()=>{
  const response=await post(f,'/api/login',{username:'rebind.child',password});
  assert.equal(response.status,200);
  return {cookie:response.headers.get('set-cookie').split(';')[0],...await response.json()};
 };
 async function createAnswer(session,title){
  const response=await rpc(f,session,'answers:create',[{title,images:[{mime:'image/png',base64:'cGFnZQ=='}]}]);
  assert.equal(response.status,200);
  return (await response.json()).result.post.id;
 }
 const sourceAnswer=await createAnswer(parent,'原档案作答');
 const switched=await rpc(f,parent,'students:set-active',[destination]);
 assert.equal(switched.status,200);
 const currentParent={...parent,generation:(await switched.json()).result.generation};
 const targetAnswer=await createAnswer(currentParent,'目标档案作答');
 const child=await childLogin();
 const rebind={action:'rebind-student',id,expectedStudentId:source,studentId:destination};
 const apply=(actor,changes={})=>post(f,'/api/members',{...rebind,...changes},actor);
 assert.equal((await apply(child)).status,403);
 assert.equal((await apply(other,{studentId:foreign})).status,404);
 assert.equal((await apply(currentParent,{studentId:foreign})).status,400);
 assert.equal((await apply(currentParent,{id:(await readSession(f,currentParent)).userId})).status,400);
 assert.equal((await apply(currentParent,{expectedStudentId:destination})).status,409);
 assert.equal((await readSession(f,child)).studentId,source);
 assert.equal((await apply(currentParent)).status,200);
 assert.equal((await fetch(f.base+'/api/session',{headers:{cookie:child.cookie}})).status,401);
 const relogged=await childLogin();
 assert.equal((await readSession(f,relogged)).studentId,destination);
 assert.notEqual((await rpc(f,relogged,'answers:get',[sourceAnswer])).status,200);
 const visible=await rpc(f,relogged,'answers:get',[targetAnswer]);
 assert.equal(visible.status,200);
 assert.equal((await visible.json()).result.title,'目标档案作答');
 assert.equal((await apply(currentParent)).status,200);
 assert.equal((await readSession(f,relogged)).studentId,destination);
});
test('family can restore its own backup when the gzip file exceeds the former 80 MiB limit', async t => {
 const f=await fixture(t),owner=await register(f,'backup.large');
 const session=await readSession(f,owner);
 const {result:{post:answer}}=await(await rpc(f,owner,'answers:create',[{
  title:'备份中的作答',images:[{mime:'image/png',base64:'cGFnZQ=='}]
 }])).json();
 const tenant=await f.server.registry.get(session.tenantId);
 const imageFile=path.join(tenant.rawAnswers.postDirectory(answer.id),answer.pageOrder[0]);
 const image=await fs.open(imageFile,'a');
 try {
  for(let i=0;i<81;i++)await image.write(require('node:crypto').randomBytes(1024*1024));
 }finally{await image.close();}
 const {result:file}=await(await rpc(f,owner,'backup:create')).json();
 const backup=await fetch(f.base+file.download,{headers:{cookie:owner.cookie}});
 assert.equal(backup.status,200);
 const {result:renamed}=await(await rpc(f,owner,'answers:rename',[answer.id,'备份之后的名字'],{
  ['answers:'+answer.id]:answer._snapshot
 })).json();
 assert.equal(renamed.title,'备份之后的名字');
 const restore=await fetch(f.base+'/api/backup/restore?generation='+owner.generation,{
  method:'POST',body:backup.body,duplex:'half',headers:{
   origin:f.base,cookie:owner.cookie,'x-csrf-token':owner.csrf,
   'content-type':'application/gzip','x-backup-confirmed':'true'
  }
 });
 const result=await restore.json();
 assert.equal(restore.status,200,JSON.stringify(result));
 assert.equal(result.restoredRecords,1);
 const current=await readSession(f,owner);
 const {result:restored}=await(await rpc(f,{...owner,generation:current.generation},'answers:get',[answer.id])).json();
 assert.equal(restored.title,'备份中的作答');
});
test('one-click recheck is durable across sessions and preserves the original draft questions',async t=>{
 const {setTimeout:delay}=require('node:timers/promises');
 const gateway=await require('../scripts/pi-fixture.cjs').startPiFixture();
 const f=await fixture(t,{sub2apiBaseUrl:gateway.baseUrl,sub2apiApiKey:'pi-fixture-key'});
 t.after(()=>gateway.close());
 const owner=await register(f,'practice-jobs.owner'), other=await register(f,'practice-jobs.other');
 const login=await post(f,'/api/login',{username:'practice-jobs.owner',password:'test-strong-123'});
 const second={cookie:login.headers.get('set-cookie').split(';')[0],...await login.json()};
 const response=await rpc(f,owner,'training:prepare-checked',[{topicId:'cnm_p010',mode:'ai',count:3,presentation:'symbolic'}]);
 const packet=await response.json();
 assert.equal(response.status,200,JSON.stringify(packet));
 const draft=packet.result, before=gateway.requests.length;
 const endpoint='/api/practice-item-jobs';
 const input={trainingId:draft.id,itemId:draft.questions[0].itemId,action:'recheck',snapshot:draft._snapshot,note:'请检查原题',generation:owner.generation};
 const [one,two]=await Promise.all([post(f,endpoint,input,owner),post(f,endpoint,{...input,generation:second.generation},second)]);
 assert.equal(one.status,202);
 assert.equal(two.status,202);
 const job=(await one.json()).job;
 assert.equal((await two.json()).job.id,job.id);
 const list=async account=>(await (await fetch(f.base+endpoint+'?generation='+account.generation,{headers:{cookie:account.cookie}})).json()).jobs;
 assert.deepEqual(await list(other),[]);
 assert.notEqual((await post(f,endpoint,{...input,generation:other.generation},other)).status,202);
 let finished;
 for(let i=0;i<150;i++){
  finished=(await list(second)).find(row=>row.id===job.id);
  if(finished?.state!=='pending')break;
  await delay(30);
 }
 assert.equal(finished?.state,'complete',JSON.stringify(finished));
 assert.equal(gateway.requests.slice(before).filter(row=>row.kind==='independent').length,1);
 assert.equal(gateway.requests.slice(before).filter(row=>row.kind==='audit').length,1);
 assert.equal(gateway.requests.slice(before).filter(row=>row.kind==='practice').length,0);
 const latest=(await (await rpc(f,second,'training:list')).json()).result.find(row=>row.id===draft.id);
 assert.equal(latest._snapshot,finished.resultSnapshot);
 assert.notEqual(latest._snapshot,draft._snapshot);
 assert.deepEqual(latest.questions,draft.questions);
 // Reproduce a restart between writing the draft and writing its task outcome.
 const {DatabaseSync}=require('node:sqlite');
 const jobsDb=new DatabaseSync(path.join(f.server.dataDir,'practice-item-jobs.sqlite'));
 try{jobsDb.prepare("UPDATE item_jobs SET state='failed',resultSnapshot=NULL WHERE id=?").run(job.id);}
 finally{jobsDb.close();}
 const restored=(await list(second)).find(row=>row.id===job.id);
 assert.equal(restored.state,'complete');
 assert.equal(restored.resultSnapshot,latest._snapshot);
 const stale=await post(f,endpoint,{...input,action:'replace',note:undefined},owner);
 assert.equal(stale.status,409);
});
test('managed review sends the original image to the verifier only for unresolved items',async t=>{
 const {chatStream}=require('./pi-sse.cjs'),calls=[];
 const f=await fixture(t,{
  sub2apiBaseUrl:'https://gateway.example.test/v1',sub2apiApiKey:'primary-fixture',
  sub2apiReviewVerifierApiKey:'verifier-fixture',
  fetchImpl:async(_url,init)=>{
   const {model,messages}=JSON.parse(init.body);
   calls.push({model,key:new Headers(init.headers).get('authorization'),parts:messages[0].content});
   return chatStream(JSON.stringify(model==='gpt-6.1-terra'?{questions:[
    {questionNo:'1-一-1',result:'正确',studentAnswer:'一半',correctAnswer:'0.5'},
    {questionNo:'1-一-2',result:'待核对',studentAnswer:'待确认原答'}
   ]}:{checks:[{questionNo:'1-一-2',result:'正确',studentAnswer:'2',correctAnswer:'2',evidence:'图中横线写了2。'}]}));
  }
 });
 const health=await(await fetch(f.base+'/health')).json();
 assert.deepEqual(health.ai,{managed:true,provider:'sub2api',model:'gpt-6.1-terra',reviewVerifier:'gpt-6.2-sol'});
 const s=await register(f,'review.parent');
 const {result:{post:answer}}=await(await rpc(f,s,'answers:create',[{title:'复核样卷',images:[{mime:'image/png',base64:'cGFnZQ=='}]}])).json();
 const response=await fetch(f.base+'/api/rpc',{method:'POST',headers:{origin:f.base,cookie:s.cookie,'content-type':'application/json',
  'x-csrf-token':s.csrf,accept:'application/x-ndjson'},body:JSON.stringify({channel:'answers:ai-review',args:[answer.id],generation:s.generation})});
 const events=(await response.text()).trim().split('\n').map(JSON.parse);
 assert.equal(events.at(-1).type,'result',JSON.stringify(events.at(-1)));
 assert.deepEqual(events.at(-1).result.review.map(q=>q.result),['正确','正确']);
 assert.ok(events.some(e=>e.type==='progress'&&e.phase==='verify'&&e.requested===1));
 assert.deepEqual(calls.map(({model,key})=>[model,key]),[['gpt-6.1-terra','Bearer primary-fixture'],['gpt-6.2-sol','Bearer verifier-fixture']]);
 assert.ok(calls[1].parts.some(p=>p.type==='image_url'));
 assert.doesNotMatch(calls[1].parts[0].text,/待确认原答|1-一-1|0\.5/);
});
test('a failed verifier leaves uncertain and contradictory judgments out of archived statistics',async t=>{
 const {chatStream}=require('./pi-sse.cjs'),calls=[];
 const f=await fixture(t,{
  sub2apiBaseUrl:'https://gateway.example.test/v1',sub2apiApiKey:'synthetic-primary',
  sub2apiReviewVerifierApiKey:'synthetic-verifier',
  fetchImpl:async(_url,init)=>{
   const {model,messages}=JSON.parse(init.body);
   calls.push({model,content:messages[0].content});
   if(model==='gpt-6.2-sol')return new Response('temporarily unavailable',{status:503});
   return chatStream(JSON.stringify({questions:[
    {questionNo:'1-1',result:'正确',studentAnswer:'2',correctAnswer:'2'},
    {questionNo:'1-2',result:'待核对',studentAnswer:'FIRST_READ_ANSWER'},
    {questionNo:'1-3',result:'错误',studentAnswer:'4',calculation:'2+2=5'}
   ]}));
  }
 });
 const user=await register(f,'verification.fallback');
 const {result:{post}}=await(await rpc(f,user,'answers:create',[{title:'合成测试',images:[{mime:'image/png',base64:'cGFnZQ=='}]}])).json();
 const {result}=await(await rpc(f,user,'answers:ai-review',[post.id])).json();
 assert.deepEqual(result.review.map(row=>row.result),['正确','待核对','待核对']);
 assert.equal(calls[0].model,'gpt-6.1-terra');
 const targets=calls.slice(1).flatMap(({model,content})=>{
  assert.equal(model,'gpt-6.2-sol');
  const prompt=content[0].text;
  assert.doesNotMatch(prompt,/"questionNo":"1-1"|2\+2=5|FIRST_READ_ANSWER/);
  return JSON.parse(prompt.split('目标（box 为整页坐标的千分比）：')[1]);
 });
 assert.deepEqual(targets,[{questionNo:'1-2',page:1},{questionNo:'1-3',page:1}]);
 const save=await rpc(f,user,'answers:save-review',[post.id,result.review,true],{['answers:'+post.id]:post._snapshot});
 assert.equal(save.status,200);
 const {result:stats}=await(await rpc(f,user,'answers:learning-stats')).json();
 assert.deepEqual([stats.questionCount,stats.correctCount,stats.accuracy,stats.mistakes.length],[1,1,100,0]);
});
test('independent review batches by page and preserves results from successful batches',async t=>{
 const {chatStream}=require('./pi-sse.cjs'),batches=[];
 const pages=['cGFnZSAx','cGFnZSAy'];
 const f=await fixture(t,{
  sub2apiBaseUrl:'https://gateway.example.test/v1',sub2apiApiKey:'synthetic-primary',
  sub2apiReviewVerifierApiKey:'synthetic-verifier',
  fetchImpl:async(_url,init)=>{
   const {model,messages}=JSON.parse(init.body);
   if(model==='gpt-6.1-terra')return chatStream(JSON.stringify({questions:[
    ...['1-1','1-2','1-3','1-4','2-1'].map(questionNo=>({
     questionNo,box:[100,200,400,500],result:'待核对',studentAnswer:'FIRST_READ'
    })),
    {questionNo:'2-2',result:'正确',studentAnswer:'2',correctAnswer:'2'}
   ]}));
   const content=messages[0].content;
   const prompt=content[0].text;
   assert.doesNotMatch(prompt,/FIRST_READ/);
   const targets=JSON.parse(prompt.split('目标（box 为整页坐标的千分比）：')[1]);
   const selectedPages=content.filter(part=>part.type==='image_url').map(part=>part.image_url.url.split(',')[1]);
   assert.deepEqual(selectedPages,[pages[targets[0].page-1]]);
   const numbers=targets.map(target=>target.questionNo);
   batches.push(targets);
   if(numbers.includes('1-4'))return new Response('temporarily unavailable',{status:503});
   const checks=[...numbers,'1-4'].map(questionNo=>({
    questionNo,result:'正确',studentAnswer:'4',correctAnswer:'4',evidence:'复核原页得到 4'
   }));
   return chatStream(JSON.stringify({checks}));
  }
 });
 const user=await register(f,'verification.batches');
 const images=pages.map(base64=>({mime:'image/png',base64}));
 const {result:{post}}=await(await rpc(f,user,'answers:create',[{title:'双页核验样卷',images}])).json();
 const {result}=await(await rpc(f,user,'answers:ai-review',[post.id])).json();
 assert.deepEqual(batches.flat().sort((a,b)=>a.questionNo.localeCompare(b.questionNo)),[
  ...['1-1','1-2','1-3','1-4'].map(questionNo=>({questionNo,page:1,box:[100,200,400,500]})),
  {questionNo:'2-1',page:2,box:[100,200,400,500]}
 ]);
 assert.deepEqual(result.review.map(row=>row.result),['正确','正确','正确','待核对','正确','正确']);
});
test('standalone HTTP provides login without pairing and isolates two registered families',async t=>{const f=await fixture(t);assert.equal((await fetch(f.base+'/api/session')).status,401);assert.equal((await fetch(f.base+'/api/pair')).status,404);const a=await register(f,'http.a'),b=await register(f,'http.b');const x=await rpc(f,a,'posts:create',[{title:'甲家庭试卷',images:[{mime:'image/png',base64:'cGFnZQ=='}]}]);assert.equal(x.status,200);const paper=(await x.json()).result.post;assert.deepEqual((await (await rpc(f,b,'posts:list')).json()).result,[]);assert.notEqual((await rpc(f,b,'posts:get',[paper.id])).status,200);assert.notEqual((await fetch(f.base+'/api/media/'+paper.id+'/'+paper.pageOrder[0],{headers:{cookie:b.cookie}})).status,200);assert.equal((await rpc(f,a,'desktop:xhs-state')).status,403);assert.equal((await post(f,'/api/rpc',{channel:'posts:list',args:[],generation:0},{...a,csrf:'bad'})).status,403);const loggedOut=await post(f,'/api/logout',{},a);assert.equal(loggedOut.status,200);assert.equal((await rpc(f,a,'posts:list')).status,401);});
test('parent creates child login and cannot manage another family account',async t=>{const f=await fixture(t),a=await register(f,'member.a'),b=await register(f,'member.b');const session=await (await fetch(f.base+'/api/session',{headers:{cookie:a.cookie}})).json();const response=await post(f,'/api/members',{action:'create',username:'member.child',password:'child-strong-123',name:'孩子甲',role:'child',studentId:session.studentId},a);assert.equal(response.status,201);const child=await response.json();assert.equal((await post(f,'/api/members',{action:'password',id:child.id,password:'new-child-pass-123'},b)).status,404);const login=await post(f,'/api/login',{username:'member.child',password:'child-strong-123'});const c={cookie:login.headers.get('set-cookie').split(';')[0],...(await login.json())};assert.equal((await rpc(f,c,'ai:save-settings',[{}])).status,403);assert.equal((await post(f,'/api/members',{action:'create',username:'evil-child',password:'evil-child-123',role:'parent'},c)).status,403);assert.equal((await post(f,'/api/members',{action:'password',id:child.id,password:'new-child-pass-123'},a)).status,200);assert.equal((await rpc(f,c,'posts:list')).status,401);});
test('concurrent tabs can only switch an active student once per session generation',async t=>{
 const f=await fixture(t),parent=await register(f,'switch.parent');
 const students=[];
 for(const name of ['学生甲','学生乙']){
  const response=await rpc(f,parent,'students:create',[name]);
  assert.equal(response.status,200);
  students.push((await response.json()).result);
 }
 const switches=await Promise.all(students.map(student=>rpc(f,parent,'students:set-active',[student.id])));
 assert.deepEqual(switches.map(response=>response.status).sort(),[200,409]);
 const {result}=await switches.find(response=>response.ok).json();
 const current=await readSession(f,parent);
 assert.equal(current.generation,parent.generation+1);
 assert.equal(current.generation,result.generation);
 assert.equal(current.studentId,result.studentId);
});
test('concurrent session refreshes agree on the fallback after another login removes a student',async t=>{
 const f=await fixture(t),parent=await register(f,'fallback.parent');
 const initial=await readSession(f,parent);
 const created=await rpc(f,parent,'students:create',['临时学生']);
 assert.equal(created.status,200);
 const student=(await created.json()).result;
 const switched=await rpc(f,parent,'students:set-active',[student.id]);
 assert.equal(switched.status,200);
 parent.generation=(await switched.json()).result.generation;

 const login=await post(f,'/api/login',{username:'fallback.parent',password:'test-strong-123'});
 assert.equal(login.status,200);
 const other={cookie:login.headers.get('set-cookie').split(';')[0],...(await login.json())};
 assert.equal((await rpc(f,other,'students:remove',[student.id],{['students:'+student.id]:student._snapshot})).status,200);

 const refreshed=await Promise.all([readSession(f,parent),readSession(f,parent)]);
 const current=await readSession(f,parent);
 for(const session of [...refreshed,current]){
  assert.equal(session.studentId,initial.studentId);
  assert.equal(session.generation,parent.generation+1);
 }
});
test('restore advances all family sessions and expires prior library downloads',async t=>{
 const f=await fixture(t),a=await register(f,'restore.a');
 const backup=await rpc(f,a,'backup:create');assert.equal(backup.status,200);const file=(await backup.json()).result;
 const bytes=Buffer.from(await(await fetch(f.base+file.download,{headers:{cookie:a.cookie}})).arrayBuffer());
 const restored=await rpc(f,a,'backup:restore',[{confirmed:true,base64:bytes.toString('base64')}]);assert.equal(restored.status,200);
 assert.equal((await rpc(f,a,'posts:list')).status,409);
 assert.equal((await fetch(f.base+file.download,{headers:{cookie:a.cookie}})).status,404);
 const current=await(await fetch(f.base+'/api/session',{headers:{cookie:a.cookie}})).json();assert.ok(current.generation>a.generation);
 assert.equal((await rpc(f,{...a,generation:current.generation},'posts:list')).status,200);
});
test('HTTP validates exact Host and Origin and limits repeated password failures',async t=>{
 const f=await fixture(t);const wrongHostStatus=await new Promise((resolve,reject)=>require('node:http').get(f.base+'/health',{headers:{Host:'other.example'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject));assert.equal(wrongHostStatus,403);
 assert.equal((await fetch(f.base+'/api/login',{method:'POST',headers:{origin:'https://other.example','content-type':'application/json'},body:'{}'})).status,403);
 await register(f,'limited.parent');
 for(let i=0;i<7;i++)assert.equal((await post(f,'/api/login',{username:'limited.parent',password:'incorrect-password'})).status,401);
 assert.equal((await post(f,'/api/login',{username:'limited.parent',password:'incorrect-password'})).status,429);
});
test('registration can be closed without blocking existing family logins',async t=>{
 const f=await fixture(t,{registration:false});await f.server.accounts.register({username:'existing.parent',password:'test-strong-123',familyName:'Existing'});
 assert.equal((await post(f,'/api/register',{username:'new.parent',password:'test-strong-123',familyName:'New'})).status,403);
 assert.equal((await post(f,'/api/login',{username:'existing.parent',password:'test-strong-123'})).status,200);
});
test('managed Sub2API credentials are available to a family without browser-side setup',async t=>{
 const configuredModel=process.env.SUB2API_MODEL;
 delete process.env.SUB2API_MODEL;
 t.after(()=>{if(configuredModel!==undefined)process.env.SUB2API_MODEL=configuredModel;});
 const {chatStream}=require('./pi-sse.cjs');
 for(const [sub2apiModel,model,reasoningEffort] of [['','gpt-6.1-terra',undefined],['gpt-6.2-sol','gpt-6.2-sol','high']]){
  await t.test(model,async t=>{
   const requests=[];
   const f=await fixture(t,{sub2apiModel,sub2apiBaseUrl:'http://127.0.0.1:8080/v1',sub2apiApiKey:'managed-fixture-key',
    fetchImpl:async(_url,options)=>{requests.push(JSON.parse(options.body));return chatStream('OK');}}),a=await register(f,'managed.parent');
   const response=await rpc(f,a,'ai:get-settings');assert.equal(response.status,200);const status=(await response.json()).result;
   assert.equal(status.provider,'openai-compatible');assert.equal(status.model,model);assert.equal(status.reasoningEffort,reasoningEffort);
   assert.equal(status.hasKey,true);assert.equal(status.managed,true);assert.equal(status.apiKey,undefined);
   const result=(await(await rpc(f,a,'ai:test-connection')).json()).result;
   assert.equal(result.connected,true);assert.equal(result.vision,true);assert.equal(requests.length,2);
   assert.ok(requests.every(request=>request.model===model&&request.reasoning_effort===reasoningEffort));
  });
 }
});
test('an export finishing its file write during restore cannot enter the replacement library',async t=>{
 const f=await fixture(t,{pdf:{close:async()=>{},render:async()=>({bytes:Buffer.from('%PDF-test'),name:'old.pdf',mime:'application/pdf'})}}),a=await register(f,'late.export');
 const created=await rpc(f,a,'posts:create',[{title:'旧试卷',images:[{mime:'image/png',base64:'cGFnZQ=='}]}]),paper=(await created.json()).result.post;
 const backup=(await(await rpc(f,a,'backup:create')).json()).result,bytes=Buffer.from(await(await fetch(f.base+backup.download,{headers:{cookie:a.cookie}})).arrayBuffer());
 let entered,release,block=true;const started=new Promise(r=>entered=r),held=new Promise(r=>release=r);t.after(()=>release());
 const write=fs.writeFile.bind(fs);t.mock.method(fs,'writeFile',async(file,...args)=>{if(block&&String(file).includes('sun-web-files-')){block=false;entered();await held;}return write(file,...args);});
 const exporting=rpc(f,a,'posts:pdf',[paper.id,paper.pageOrder]);await started;
 assert.equal((await rpc(f,a,'backup:restore',[{confirmed:true,base64:bytes.toString('base64')}])).status,200);
 release();assert.equal((await exporting).status,409);
});
module.exports={fixture,post,register,rpc};

test('global admin has an independent session and can manage all tenant users',async t=>{
 const f=await fixture(t,{adminUsername:'admin.test',adminPassword:'admin-test-password-123',adminName:'测试超级管理员'});const family=await register(f,'tenant.parent');
 const adminLogin=await post(f,'/api/login',{username:'admin.test',password:'admin-test-password-123'});assert.equal(adminLogin.status,200);const admin={cookie:adminLogin.headers.get('set-cookie').split(';')[0],...(await adminLogin.json())};assert.equal(admin.role,'admin');
 const session=await (await fetch(f.base+'/api/session',{headers:{cookie:admin.cookie}})).json();assert.equal(session.role,'admin');
 const overview=await (await fetch(f.base+'/api/admin/overview',{headers:{cookie:admin.cookie}})).json();assert.equal(overview.admin.username,'admin.test');assert.equal(overview.tenants.length,1);const user=overview.users.find(u=>u.username==='tenant.parent');assert.equal(user.role,'parent');
 assert.equal((await post(f,'/api/admin/users',{action:'disabled',id:user.id,disabled:true},admin)).status,200);assert.equal((await post(f,'/api/login',{username:'tenant.parent',password:'test-strong-123'})).status,401);assert.equal((await rpc(f,family,'posts:list')).status,401);
});
test('family users cannot access global admin routes',async t=>{const f=await fixture(t,{adminUsername:'admin.test2',adminPassword:'admin-test-password-123'}),family=await register(f,'family.only');assert.equal((await fetch(f.base+'/api/admin/overview',{headers:{cookie:family.cookie}})).status,403);});
test('admin routing, CSRF and logout remain independent of the family workbench',async t=>{
 const f=await fixture(t,{adminUsername:'global.admin',adminPassword:'global-admin-123'});
 assert.equal((await fetch(f.base+'/admin',{redirect:'manual'})).status,302);
 assert.equal((await fetch(f.base+'/api/admin/overview')).status,401);
 const login=await post(f,'/api/login',{username:'global.admin',password:'global-admin-123'}),admin={cookie:login.headers.get('set-cookie').split(';')[0],...(await login.json())};
 const app=await fetch(f.base+'/app',{redirect:'manual',headers:{cookie:admin.cookie}});assert.equal(app.status,302);assert.equal(app.headers.get('location'),'/admin');
 assert.equal((await rpc(f,admin,'posts:list')).status,403);
 assert.equal((await post(f,'/api/admin/users',{action:'create-admin',username:'other.admin',password:'other-admin-123'},{...admin,csrf:'wrong'})).status,403);
 const created=await post(f,'/api/admin/users',{action:'create-admin',username:'other.admin',password:'other-admin-123'},admin);assert.equal(created.status,201);
 const second=await created.json();assert.equal((await post(f,'/api/admin/users',{action:'admin-disabled',id:second.id,disabled:true},admin)).status,200);
 assert.equal((await post(f,'/api/login',{username:'other.admin',password:'other-admin-123'})).status,401);
 const before=(await(await fetch(f.base+'/api/admin/overview',{headers:{cookie:admin.cookie}})).json());assert.equal(before.tenants.length,0);assert.equal(before.admins.length,2);assert.equal(JSON.stringify(before).includes('password_hash'),false);
 assert.equal((await post(f,'/api/logout',{},admin)).status,200);assert.equal((await fetch(f.base+'/api/admin/overview',{headers:{cookie:admin.cookie}})).status,401);
});

test('the standalone Web page owns its template and loads deferred, cacheable assets',async t=>{
 const f=await fixture(t),s=await register(f,'refactor.parent');
 const oldPath='/docs/'+encodeURIComponent('原型图.html');
 const options={redirect:'manual',headers:{cookie:s.cookie}};
 const response=await fetch(f.base+'/app',options);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');
 const html=await response.text();
 assert.match(html,/<title>知芽 · 家庭学习工作台<\/title>/);assert.match(html,/src="\/public\/workspace\.js"[^>]*defer/);assert.match(html,/workspace-base\.css/);assert.doesNotMatch(html,/<style[\s>]/);assert.match(html,/href="#workspaceMain"/);
 assert.doesNotMatch(html,/<script[^>]+src="[^"]*cytoscape/,'optional graph libraries must not block startup');
 const script=await fetch(f.base+'/public/workspace.js',{headers:{cookie:s.cookie}});assert.equal(script.status,200);const etag=script.headers.get('etag');assert.ok(etag);assert.match(script.headers.get('cache-control'),/private/);assert.doesNotMatch(script.headers.get('cache-control'),/no-store/);
 assert.equal((await fetch(f.base+'/public/workspace.js',{headers:{cookie:s.cookie,'if-none-match':etag}})).status,304);
 const data=await fetch(f.base+'/api/session',{headers:{cookie:s.cookie,'if-none-match':etag}});assert.equal(data.status,200);assert.equal(data.headers.get('cache-control'),'no-store');
 const oldBookmark=await fetch(f.base+oldPath,options);
 assert.equal(oldBookmark.status,302);
 assert.equal(oldBookmark.headers.get('location'),'/app');
 for(const pathname of ['/app',oldPath]){
  const anonymous=await fetch(f.base+pathname,{redirect:'manual'});
  assert.equal(anonymous.status,302);
  assert.equal(anonymous.headers.get('location'),'/login');
 }
});

test('static compression varies representations and private API responses remain uncached',async t=>{
 const f=await fixture(t),s=await register(f,'compression.parent');
 const response=await fetch(f.base+'/public/workspace.js',{headers:{cookie:s.cookie,'accept-encoding':'gzip'}});assert.equal(response.status,200);assert.equal(response.headers.get('content-encoding'),'gzip');assert.match(response.headers.get('vary'),/Accept-Encoding/i);assert.match(await response.text(),/__exam2pdfBootComplete/);
 const identity=await fetch(f.base+'/public/workspace.js',{headers:{cookie:s.cookie,'accept-encoding':'identity','if-none-match':response.headers.get('etag')}});assert.equal(identity.status,200);assert.equal(identity.headers.get('content-encoding'),null);
});

test('the shared curriculum catalogue exposes learning metadata without diagnostic reference answers',async t=>{
 const f=await fixture(t),s=await register(f,'catalogue.parent'),response=await rpc(f,s,'learning:catalog',[{limit:1000}]),data=(await response.json()).result;
 const next=await rpc(f,s,'learning:catalog',[{limit:1000,offset:data.nextOffset}]);
 const remaining=(await next.json()).result;
 assert.equal(data.total,require('../core/taxonomy.cjs').topics.length);
 const topics=[...data.topics,...remaining.topics];
 assert.equal(new Set(topics.map(topic=>topic.id)).size,data.total);
 assert.ok(topics[0].mastery_criteria.length);
 assert.ok(topics.every(topic=>!Object.hasOwn(topic,'diagnostic_question')));
});

test('public material preview is available to parents and excludes answer pages',async t=>{
 const f=await fixture(t);
 const {digest,directoryFor}=require('../lib/practice-materials.cjs');
 const dir=directoryFor(f.server.dataDir);
 await fs.mkdir(dir,{recursive:true});
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3WQAAAAASUVORK5CYII=','base64');
 const imageHash=digest(bytes),answerHash=digest('fixture answer');
 await fs.writeFile(path.join(dir,imageHash+'.png'),bytes);
 await fs.writeFile(path.join(dir,answerHash+'.png'),'fixture answer');
 await fs.writeFile(path.join(dir,'index.json'),JSON.stringify([
  {kind:'textbook',contentHash:imageHash},
  {kind:'answers',contentHash:answerHash}
 ]));
 const parent=await register(f,'materials.parent'),student=await readSession(f,parent);
 assert.equal((await post(f,'/api/members',{action:'create',username:'materials.child',password:'child-strong-123',name:'孩子',role:'child',studentId:student.studentId},parent)).status,201);
 const login=await post(f,'/api/login',{username:'materials.child',password:'child-strong-123'});
 assert.equal(login.status,200);
 const preview=f.base+'/api/materials/'+imageHash;
 assert.equal((await fetch(preview)).status,401);
 const response=await fetch(preview,{headers:{cookie:parent.cookie}});
 assert.equal(response.status,200);
 assert.equal(response.headers.get('content-type'),'image/png');
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
 assert.equal((await fetch(preview,{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}})).status,403);
 assert.equal((await fetch(f.base+'/api/materials/'+answerHash,{headers:{cookie:parent.cookie}})).status,404);
});

test('parent textbook search pages through all results and distinguishes matching editions',async t=>{
 const f=await fixture(t),parent=await register(f,'books.parent');
 const db=require('../lib/textbook-library.cjs').openIndex(f.server.dataDir,true);
 try {
  const book=db.prepare('INSERT INTO books VALUES(?,?,?,?,?,?,?,?)');
  const page=db.prepare('INSERT INTO pages VALUES(?,?,?,?,?,0)');
  for(const [id,edition] of [['a'.repeat(64),'甲版'],['b'.repeat(64),'乙版']]){
   book.run(id,'同名教材','数学',2,'上',edition,'textbook',17);
   for(let n=1;n<=17;n++)page.run(id,n,'fraction','fraction','pdf');
  }
 } finally {db.close();}
 const search=offset=>fetch(f.base+'/api/textbooks?q=fraction&grade=2&pageOffset='+offset,{headers:{cookie:parent.cookie}});
 const first=await (await search(0)).json();
 assert.equal(first.pages.length,30);
 assert.equal(first.nextPageOffset,30);
 const second=await (await search(first.nextPageOffset)).json();
 assert.equal(second.pages.length,4);
 assert.equal(second.nextPageOffset,null);
 const all=[...first.pages,...second.pages];
 assert.equal(new Set(all.map(p=>p.bookId+'/'+p.pdfPage)).size,34);
 assert.deepEqual([...new Set(all.map(p=>p.edition))],['甲版','乙版']);
 assert.equal((await search(-1)).status,400);
});

test('fixed paper opens its original PDF for the parent without a rendering job',async t=>{
 const f=await fixture(t);
 const parent=await register(f,'original.parent'), student=await readSession(f,parent);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'original-assessment-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const bytes=require('./pdf-fixture.cjs').makePdf('Original paper');
 await fs.writeFile(path.join(dir,'固定测评卷.pdf'),bytes);
 await require('../scripts/import-textbook-library.cjs').importDirectory({archiveRoot:dir,dataDir:f.server.dataDir});
 const id=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
 const link=f.base+'/api/textbooks/'+id+'/original.pdf';
 assert.equal((await fetch(link)).status,401);
 const response=await fetch(link,{headers:{cookie:parent.cookie}});
 assert.equal(response.headers.get('content-type'),'application/pdf');
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
 await post(f,'/api/members',{action:'create',username:'original.child',password:'child-strong-123',role:'child',studentId:student.studentId},parent);
 const login=await post(f,'/api/login',{username:'original.child',password:'child-strong-123'});
 assert.equal((await fetch(link,{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}})).status,403);
});

test('child photos use the family’s opt-in and expose only progress until a parent confirms the draft', async t => {
 const {randomUUID}=require('node:crypto');
 const {setTimeout:delay}=require('node:timers/promises');
 const {chatStream}=require('./pi-sse.cjs');
 let calls=0, release;
 let gate=new Promise(resolve=>{release=resolve;});
 t.after(()=>release());
 const f=await fixture(t,{sub2apiBaseUrl:'https://example.test/v1',sub2apiApiKey:'fixture',
  sub2apiReviewVerifierModel:'',sub2apiReviewVerifierApiKey:'',fetchImpl:async()=>{
   calls++;await gate;
   if(calls===2)return new Response(JSON.stringify({error:{message:'synthetic unreadable page'}}),{status:400,headers:{'content-type':'application/json'}});
   return chatStream(JSON.stringify({questions:[{questionNo:'1',result:'正确',studentAnswer:'34',correctAnswer:'34'}]}));
  }});
 const owner=await register(f,'photo.parent'),other=await register(f,'photo.other');
 const {studentId}=await readSession(f,owner);
 assert.equal((await post(f,'/api/members',{action:'create',username:'photo.child',password:'photo-strong-12345',name:'孩子',role:'child',studentId},owner)).status,201);
 const login=await post(f,'/api/login',{username:'photo.child',password:'photo-strong-12345'});
 const child={cookie:login.headers.get('set-cookie').split(';')[0],...await login.json()};
 const result=async(session,channel,args=[],expected={})=>{
  const response=await rpc(f,session,channel,args,expected);
  const data=await response.json();assert.equal(response.status,200,JSON.stringify(data));return data.result;
 };
 const enable=(session,enabled)=>rpc(f,session,'family:set-child-photo-review',[enabled]);
 const upload={title:'合成照片',images:[{mime:'image/png',base64:'cGFnZQ=='}],uploadId:randomUUID(),childPhotoAutoReview:true};
 const submit=input=>result(child,'answers:create',[input]);
 const poll=(session,id)=>fetch(f.base+'/api/answer-review-jobs?'+new URLSearchParams({answerId:id,generation:session.generation}),{headers:{cookie:session.cookie}});
 assert.equal((await readSession(f,child)).childPhotoAutoReview,false);
 assert.equal((await enable(child,true)).status,403);
 assert.equal((await enable(owner,'false')).status,400);
 const old=await submit(upload);
 assert.equal(old.post.childReviewState,'submitted');
 assert.equal((await enable(owner,true)).status,200);
 assert.equal((await readSession(f,child)).childPhotoAutoReview,true);
 assert.equal((await readSession(f,other)).childPhotoAutoReview,false);
 assert.equal((await submit(upload)).post.childReviewState,'submitted');
 assert.equal((await (await poll(owner,old.post.id)).json()).job,null);
 const active={...upload,uploadId:randomUUID()};
 const [a,b]=await Promise.all([submit(active),submit(active)]);
 assert.equal(a.post.id,b.post.id);
 assert.equal(a.post.childReviewState,'processing');
 assert.equal((await poll(child,a.post.id)).status,403);
 assert.equal((await rpc(f,child,'answers:ai-review',[a.post.id])).status,403);
 const list=()=>result(child,'answers:list');
 assert.equal((await list()).find(row=>row.id===a.post.id).childReviewState,'processing');
 assert.equal((await enable(owner,false)).status,200);
 release();
 let job;
 for(let i=0;i<150;i++){job=await (await poll(owner,a.post.id)).json();if(job.job?.state==='complete')break;await delay(25);}
 assert.equal(job.draft?.review[0].correctAnswer,'34');
 assert.equal(calls,1);
 assert.equal((await poll(other,a.post.id)).status,404);
 assert.equal((await submit(active)).post.childReviewState,'awaiting_parent');
 assert.equal((await result(child,'answers:upload-receipt',[active.uploadId])).post.childReviewState,'awaiting_parent');
 const awaiting=(await list()).find(row=>row.id===a.post.id);
 assert.equal(awaiting.childReviewState,'awaiting_parent');
 assert.deepEqual(awaiting.review,[]);
 const snapshot={['answers:'+a.post.id]:job.answerSnapshot};
 assert.equal((await rpc(f,child,'answers:save-review',[a.post.id,job.draft.review,true],snapshot)).status,403);
 await result(owner,'answers:save-review',[a.post.id,job.draft.review,true],snapshot);
 const confirmed=(await list()).find(row=>row.id===a.post.id);
 assert.equal(confirmed.childReviewState,'confirmed');
 assert.equal(confirmed.review[0].correctAnswer,'34');
 assert.equal((await enable(owner,true)).status,200);
 gate=new Promise(resolve=>{release=resolve;});
 const interrupted={...upload,uploadId:randomUUID()};
 const waiting=await submit(interrupted);
 for(let i=0;i<100&&calls<2;i++)await delay(10);
 assert.equal(calls,2);
 assert.equal((await enable(owner,false)).status,200);
 release();
 let failed;
 for(let i=0;i<150;i++){failed=await (await poll(owner,waiting.post.id)).json();if(failed.job?.state==='failed')break;await delay(25);}
 assert.equal(failed.job?.state,'failed');
 const retryUpload=await submit(interrupted);
 assert.equal(retryUpload.post.childReviewState,'needs_parent');
 assert.equal(calls,2);
 const retry=await post(f,'/api/answer-review-jobs',{answerId:waiting.post.id,snapshot:failed.answerSnapshot,requestId:randomUUID(),generation:owner.generation},owner);
 assert.equal(retry.status,202);
 let retried;
 for(let i=0;i<150;i++){retried=await (await poll(owner,waiting.post.id)).json();if(retried.job?.state==='complete')break;await delay(25);}
 assert.equal(retried.draft?.review[0].correctAnswer,'34');
 assert.equal((await submit({...upload,uploadId:randomUUID()})).post.childReviewState,'submitted');
 assert.equal(calls,3);
});

test('weekly automation stays private, retries an invalid draft and coalesces concurrent visits', async t=>{
 const {chatStream}=require('./pi-sse.cjs');
 let calls=0;
 const f=await fixture(t,{sub2apiBaseUrl:'https://example.test/v1',sub2apiApiKey:'synthetic',fetchImpl:async()=>{
  calls++;
  return chatStream(calls===1?'{}':JSON.stringify({observations:[{refs:['Q1']}],childMessage:'你愿意自己检查。',suggestion:null}));
 }});
 const parent=await register(f,'auto.weekly'),other=await register(f,'auto.other');
 const session=await readSession(f,parent),id=session.studentId;
 const call=async(account,channel,args,expected)=>{const res=await rpc(f,account,channel,args,expected);const body=await res.json();assert.equal(res.status,200,JSON.stringify(body.error));return body.result;};
 await post(f,'/api/members',{action:'create',username:'weekly.child',name:'孩子',password:'test-strong-123',role:'child',studentId:id},parent);
 const login=await post(f,'/api/login',{username:'weekly.child',password:'test-strong-123'});
 const child={cookie:login.headers.get('set-cookie').split(';')[0],...await login.json()};
 assert.equal((await rpc(f,child,'family:set-automation',['weekly',true])).status,403);
 assert.equal((await readSession(f,parent)).automationSettings.weekly,false);
 await call(parent,'family:set-automation',['weekly',true]);
 assert.equal((await readSession(f,other)).automationSettings.weekly,false);
 const {post:paper}=await call(parent,'answers:create',[{title:'合成',subject:'数学',images:[{mime:'image/png',base64:'YQ=='}]}]);
 await call(parent,'answers:save-review',[paper.id,[{questionNo:'1',questionText:'3+4',correctAnswer:'7',result:'正确',studentAnswer:'7'}],true],{['answers:'+paper.id]:paper._snapshot});
 const children=await Promise.all([1,2].map(()=>call(child,'growth:get',[])));
 assert.ok(children.every(g=>g.message===null));
 let g;
 for(let i=0;i<30;i++){
  g=await call(parent,'growth:get',[]);
  if(g.reports.length)break;
  await new Promise(resolve=>setTimeout(resolve,25));
 }
 assert.equal(g.reports[0]?.status,'draft',JSON.stringify({calls,evidence:g.weekly.evidence,settings:(await readSession(f,parent)).automationSettings}));
 assert.equal(calls,2);
 assert.equal((await call(child,'growth:get',[])).message,null);
});

test('opted-in child photo releases individually proven results and honors withdrawal while AI is reading',async t=>{
 const {randomUUID}=require('node:crypto');
 const {setTimeout:delay}=require('node:timers/promises');
 const {chatStream}=require('./pi-sse.cjs');
 const first=[
  {questionNo:'1-一-1',questionText:'76 + 21 =',studentAnswer:'96',result:'错误',correctAnswer:'97',solutionSummary:'首读原始说明',clearOriginal:true},
  {questionNo:'1-二-1',questionText:'请解释做法',studentAnswer:'只给家长看的手写作答',result:'错误',correctAnswer:'只给家长看的完整解答',solutionSummary:'需要人工核对',clearOriginal:true}
 ];
 const originalImage='data:image/png;base64,cGFnZQ==';
 let blindCalls=0,release,gate;
 t.after(()=>release?.());
 const f=await fixture(t,{sub2apiBaseUrl:'https://gateway.example.test/v1',sub2apiApiKey:'primary-fixture',
  sub2apiReviewVerifierModel:'gpt-6.2-sol',sub2apiReviewVerifierApiKey:'verifier-fixture',
  fetchImpl:async(_url,init)=>{
   const {model,messages}=JSON.parse(init.body);
   if(model!=='gpt-6.2-sol')return chatStream(JSON.stringify({questions:first}));
   const content=messages[0].content;
   assert.ok(content.some(part=>part.image_url?.url===originalImage));
   assert.doesNotMatch(content[0].text,/76 \+ 21|只给家长|首读原始说明|1-二-1/);
   blindCalls++;
   if(gate)await gate;
   return chatStream(JSON.stringify({checks:[{...first[0],evidence:'独立转录'}]}));
  }});
 const parent=await register(f,'auto.photo.parent');
 const {studentId}=await readSession(f,parent);
 const account={username:'auto.photo.child',password:'photo-strong-12345'};
 assert.equal((await post(f,'/api/members',{...account,action:'create',name:'孩子',role:'child',studentId},parent)).status,201);
 const login=await post(f,'/api/login',account);
 const child={cookie:login.headers.get('set-cookie').split(';')[0],...await login.json()};
 const result=async(session,channel,args)=>{
  const response=await rpc(f,session,channel,args);
  const data=await response.json();
  assert.equal(response.status,200,JSON.stringify(data));
  return data.result;
 };
 const upload=()=>({title:'合成照片',images:[{mime:'image/png',base64:'cGFnZQ=='}],uploadId:randomUUID(),childPhotoFeedback:true});
 const submit=(session,input)=>result(session,'answers:create',[input]);
 const set=enabled=>result(parent,'family:set-automation',['feedback',enabled]);
 const poll=async (id,session)=>fetch(f.base+'/api/answer-review-jobs?'+new URLSearchParams({answerId:id,generation:session.generation}),{headers:{cookie:session.cookie}});
 const waitFor=async fn=>{
  for(let i=0;i<200;i++){const value=await fn();if(value)return value;await delay(20);}
  assert.fail('反馈任务未完成');
 };
 const old=upload();
 await submit(child,old);
 await set(true);
 assert.equal((await submit(child,old)).post.childReviewState,'submitted');
 assert.equal((await submit(parent,upload())).post.childPhotoFeedback,undefined);
 const {post:answer}=await submit(child,upload());
 const published=await waitFor(async()=>{
  const row=await result(child,'answers:get',[answer.id]);return row.reviewStatus==='confirmed' && row;
 });
 assert.equal(blindCalls,1);
 assert.equal(published.autoFeedback.pending,1);
 assert.equal(published.autoFeedback.released,1);
 assert.ok(Date.parse(published.autoFeedback.publishedAt));
 assert.deepEqual(published.review.map(q=>q.result),['错误','待核对']);
 assert.equal(published.review[0].correctAnswer,'97');
 assert.doesNotMatch(JSON.stringify(published),/只给家长|首读原始说明|独立转录/);
 assert.equal((await poll(answer.id,child)).status,403);
 const privateDraft=await (await poll(answer.id,parent)).json();
 assert.equal(privateDraft.draft.feedbackEvidence['1-一-1'].blindRead.evidence,'独立转录');
 assert.equal(privateDraft.draft.review[1].correctAnswer,'只给家长看的完整解答');
 gate=new Promise(resolve=>{release=resolve;});
 const {post:next}=await submit(child,upload());
 await waitFor(()=>blindCalls===2);
 await set(false);
 release();
 await waitFor(async()=>(await (await poll(next.id,parent)).json()).job?.state==='complete');
 const withdrawn=await result(child,'answers:get',[next.id]);
 assert.equal(withdrawn.childReviewState,'awaiting_parent');
 assert.deepEqual(withdrawn.review,[]);
});
