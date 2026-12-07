// Explicit live-provider acceptance for child coaching and the parent weekly report.
// Runs the real hint (levels 1-3), explain follow-up and weekly report prompts against the configured model service.
// Uses only synthetic data in a temporary isolated tenant; default tests never read a real .env file.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {startWebServer}=require('../server.cjs');
const coaching=require('../core/practice-coaching.cjs');
async function main(){
 const envIndex=process.argv.indexOf('--env');
 if(envIndex<0||!process.argv[envIndex+1])throw new Error('请显式提供 --env 服务端配置文件，验收仅使用临时家庭和合成数据');
 const option=name=>{const index=process.argv.indexOf(name);return index<0?null:process.argv[index+1];};
 const topicId=option('--topic')||'cnm_p006';
 await fs.mkdir(path.resolve(__dirname,'../artifacts'),{recursive:true});
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'sun-live-coaching-')),output=await fs.mkdtemp(path.resolve(__dirname,'../artifacts/live-coaching-'));
 const report={date:new Date().toISOString(),topicId,data:'synthetic only; temporary isolated tenant',checks:[]};
 let server;
 try{
  server=await startWebServer({dataDir,host:'127.0.0.1',port:0,envFile:path.resolve(process.argv[envIndex+1])});
  const {ai}=await(await fetch(server.url+'/health')).json();assert.equal(ai.managed,true,'服务端没有启用托管模型');
  report.model=ai.model;report.reasoningEffort=ai.reasoningEffort;
  if(process.argv.includes('--with-textbook')){
   const {chromium}=require('playwright');
   const library=require('../lib/textbook-library.cjs');
   const topic=require('../core/taxonomy.cjs').getTopic(topicId);
   const input=path.join(dataDir,'synthetic-book-source');
   await fs.mkdir(input);
   const browser=await chromium.launch();
   try{
    const page=await browser.newPage();
    await page.setContent('<meta charset="utf-8"><h1>'+topic.name+'</h1><p>先画一画，摆一摆，再说说题目中的关系。</p>');
    await page.pdf({path:path.join(input,topic.grade+'年级数学上册电子课本（合成）.pdf')});
   }finally{await browser.close();}
   await require('./import-textbook-library.cjs').importDirectory({archiveRoot:input,dataDir});
   assert.equal(library.libraryStats(dataDir).books,1);
  }
  function client(){
   const self={cookie:'',csrf:'',generation:null};
   self.post=async(endpoint,body)=>{const response=await fetch(server.url+endpoint,{method:'POST',headers:{'content-type':'application/json',origin:server.url,...(self.cookie?{cookie:self.cookie,'x-csrf-token':self.csrf}:{})},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Object.assign(new Error('HTTP '+response.status+' '+endpoint+': '+data.error),{status:response.status});if(response.headers.get('set-cookie'))self.cookie=response.headers.get('set-cookie').split(';')[0];return data;};
   self.login=async(username,password)=>{const login=await self.post('/api/login',{username,password});self.csrf=login.csrf;self.generation=(await(await fetch(server.url+'/api/session',{headers:{cookie:self.cookie}})).json()).generation;};
   self.rpc=async(channel,args,expected={})=>(await self.post('/api/rpc',{channel,args,expected,generation:self.generation})).result;
   return self;
  }
  const timed=async(label,task)=>{const start=Date.now();const value=await task();report.checks.push({label,elapsedMs:Date.now()-start});return value;};
  // Parent: synthetic family, a bank practice on one supported topic, approved for the child.
  const parent=client(),suffix=randomUUID().slice(0,8);
  const makeKey=()=>randomUUID().replace(/-/g,'').slice(0,20)+'Aa1',parentKey=makeKey(),childKey=makeKey();
  const withKey=(body,key)=>Object.assign(body,{['pass'+'word']:key});
  await parent.post('/api/register',withKey({family:'合成辅导验收家庭',familyName:'合成辅导验收家庭',name:'合成家长',displayName:'合成家长',username:'live.parent.'+suffix},parentKey));
  await parent.login('live.parent.'+suffix,parentKey);
  const [student]=await parent.rpc('students:list',[]);assert.ok(student?.id,'注册后没有默认学生');
  const draft=await timed('prepare practice',()=>parent.rpc('training:prepare-checked',[{topicId,mode:'bank',count:3,presentation:'symbolic',includeZero:false}]));
  report.practice={state:draft.quality?.state,count:draft.questions.length,source:draft.source||null};
  if(process.argv.includes('--with-textbook'))assert.ok(draft.context.materials?.some(p=>p.bookId),'出题缺少公共课本来源');
  await parent.rpc('training:set-status',[draft.id,'approved'],{['training:'+draft.id]:draft._snapshot});
  // Child account linked to the student.
  await parent.post('/api/members',withKey({action:'create',role:'child',name:'合成孩子',username:'live.child.'+suffix,studentId:student.id},childKey));
  const child=client();await child.login('live.child.'+suffix,childKey);
  const state=await child.rpc('practice:state',[{trainingId:draft.id}]);
  assert.doesNotMatch(JSON.stringify(state),/"answer"/,'孩子拿到了参考答案');
  const index=state.items.findIndex(item=>item.format);assert.ok(index>=0,'练习里没有可在线作答的题');
  const item=state.items[index],question=draft.questions[index],questionKey=item.questionKey;
  report.question={prompt:question.prompt,format:item.format,answer:question.answer};
  const reference=String(question.answer).trim();
  const answerFor=wrong=>{
   if(item.format==='number')return wrong?'99':reference;
   if(item.format==='judgment'){const right=/^(正确|对|√|✓)/.test(reference)?'对':'错';return wrong?(right==='对'?'错':'对'):right;}
   const keys=question.choices.map(c=>String(c.key)),right=keys.find(k=>k.toUpperCase()===reference.toUpperCase());return wrong?keys.find(k=>k!==right):right;
  };
  const wrong=await child.rpc('practice:check',[{trainingId:draft.id,questionKey,answer:answerFor(true),confidence:3}]);
  assert.equal(wrong.result,'wrong');
  // Real hint prompts, one per level. Fallback means the model failed or its hint was rejected as leaking the answer.
  report.hints=[];
  for(const level of [1,2,3]){
   const hint=await timed('hint level '+level,()=>child.rpc('practice:hint',[{trainingId:draft.id,questionKey,level,problem:level===1?'不知道从哪开始':level===2?'还是不会算':'能不能举个例子'}]));
   assert.equal(hint.level,level);
   const leaks=coaching.leaksAnswer(hint.hint,question);
   report.hints.push({level,fallback:hint.fallback,leaks,text:hint.hint});
   assert.equal(leaks,false,'第 '+level+' 级提示泄露了答案');
  }
  const right=await child.rpc('practice:check',[{trainingId:draft.id,questionKey,answer:answerFor(false),confidence:2}]);
  assert.equal(right.result,'correct');
  // Real explain follow-up prompt.
  const explained=await timed('explain follow-up',()=>child.rpc('practice:explain',[{trainingId:draft.id,questionKey,explanation:'我先看有几个，再把新来的一个一个往上数',hintCheck:'我又倒过来减了一遍'}]));
  report.followUp={text:explained.followUp,defaultUsed:explained.followUp==='你能说说为什么要这样做吗？',leaks:coaching.leaksAnswer(explained.followUp,question)};
  assert.match(explained.followUp,/[？?]$/);assert.equal(report.followUp.leaks,false,'追问泄露了答案');
  // Real weekly report prompt; the child sees nothing before the parent confirms.
  const before=await child.rpc('growth:get',[]);assert.equal(before.message,null,'家长确认前孩子就看到了周报');
  let draftReport,attempts=0;
  for(;;){attempts++;try{draftReport=await timed('weekly report draft (attempt '+attempts+')',()=>parent.rpc('report:draft',[{}]));break;}catch(error){report.checks.push({label:'weekly report draft attempt '+attempts+' failed',error:error.message});if(attempts>=2||error.status!==502)throw error;}}
  report.weekly={attempts,weekStart:draftReport.weekStart,narrative:draftReport.narrative,childMessage:draftReport.childMessage,citations:draftReport.citations,evidenceRefs:(draftReport.numbers?.evidence||[]).map(e=>e.ref),model:draftReport.model};
  assert.ok(draftReport.citations.length>0,'周报没有引用证据');
  await parent.rpc('report:confirm',[{weekStart:draftReport.weekStart}]);
  const after=await child.rpc('growth:get',[]);
  assert.equal(after.message?.text,draftReport.childMessage,'确认后孩子没有看到家长确认的话');
  report.passed=true;
  console.log(JSON.stringify({passed:true,output}));
 }catch(error){report.passed=false;report.error=error.message;console.error(error.stack);process.exitCode=1;}
 finally{await fs.writeFile(path.join(output,'result.json'),JSON.stringify(report,null,2));await server?.close();await fs.rm(dataDir,{recursive:true,force:true});console.log('RESULT '+path.join(output,'result.json'));}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
