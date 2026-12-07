// Explicit live-provider acceptance. Default tests never read a real .env file.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {startWebServer}=require('../server.cjs');
const {sub2apiModelSettings}=require('../lib/sub2api-model.cjs');
async function main(){
 const envIndex=process.argv.indexOf('--env');
 if(envIndex<0||!process.argv[envIndex+1])throw new Error('请显式提供 --env 服务端配置文件，验收仅使用临时家庭和合成数据');
 const config={};for(const line of (await fs.readFile(path.resolve(process.argv[envIndex+1]),'utf8')).split(/\r?\n/)){const m=line.match(/^\s*(SUB2API_(?:BASE_URL|MODEL|API_KEY))\s*=\s*(.*?)\s*$/);if(m)config[m[1]]=m[2].replace(/^['"]|['"]$/g,'');}
 if(!config.SUB2API_API_KEY)throw new Error('服务端未配置 Sub2API Key');
 await fs.mkdir(path.resolve(__dirname,'../artifacts'),{recursive:true});
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'sun-live-practice-')),output=await fs.mkdtemp(path.resolve(__dirname,'../artifacts/live-practice-'));
 const ai=sub2apiModelSettings(config.SUB2API_MODEL);
 let server;const report={date:new Date().toISOString(),...ai,data:'synthetic only; temporary isolated tenant',results:[]};
 try{
  server=await startWebServer({dataDir,host:'127.0.0.1',port:0,sub2apiApiKey:config.SUB2API_API_KEY,sub2apiBaseUrl:config.SUB2API_BASE_URL,sub2apiModel:ai.model});
  let cookie='',csrf='';
  async function post(endpoint,body){const response=await fetch(server.url+endpoint,{method:'POST',headers:{'content-type':'application/json',origin:server.url,...(cookie?{cookie,'x-csrf-token':csrf}:{})},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw new Error('HTTP '+response.status+': '+data.error);if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];return data;}
  const username='live.'+randomUUID().slice(0,12),password=randomUUID();await post('/api/register',{family:'合成验收家庭',familyName:'合成验收家庭',name:'合成家长',displayName:'合成家长',username,password});const login=await post('/api/login',{username,password});csrf=login.csrf;
  const session=await(await fetch(server.url+'/api/session',{headers:{cookie}})).json();
  async function rpc(channel,args,expected={}){return (await post('/api/rpc',{channel,args,expected,generation:session.generation})).result;}
  const tutorOnly=process.argv.includes('--tutor-only');
  const option=name=>{const index=process.argv.indexOf(name);return index<0?null:process.argv[index+1];};
  const requestedTopics=option('--topics')?.split(','),count=Number(option('--count')||3),presentation=option('--presentation')||'auto';
  assert.ok(Number.isInteger(count)&&count>=3&&count<=6);assert.ok(['auto','visual','symbolic'].includes(presentation));
  const supported=['cnm_p001','cnm_p003','cnm_p006','cnm_p010','cnm_p013'];if(requestedTopics)assert.ok(requestedTopics.every(t=>supported.includes(t)));
  for(const topicId of (requestedTopics||(tutorOnly?['cnm_p003']:supported))){
   const start=Date.now();let result;
   try{
    const draft=await rpc('training:prepare-checked',[{topicId,mode:'ai',count,presentation,includeZero:false}]);
    assert.ok(draft.questions.every(question=>question.origin?.model===ai.model));
    result={topicId,presentation,state:draft.quality.state,count:draft.questions.length,figures:draft.questions.filter(q=>q.figure).length,calls:draft.quality.calls,elapsedMs:Date.now()-start,repairDetails:draft.quality.items.map(i=>({state:i.state,checks:i.checks.filter(c=>c.status!=='pass')}))};
    assert.equal(draft.quality.state,'passed','受支持题型仍有需核对项');
    await rpc('training:set-status',[draft.id,'approved'],{['training:'+draft.id]:draft._snapshot});
    const pdf=await rpc('training:export-pdf',[draft.id,false]);const bytes=Buffer.from(await(await fetch(server.url+pdf.download,{headers:{cookie}})).arrayBuffer());assert.equal(bytes.subarray(0,4).toString(),'%PDF');await fs.writeFile(path.join(output,topicId+'.pdf'),bytes);
    if(tutorOnly){const index=draft.questions.findIndex(q=>q.figure);assert.ok(index>=0,'需要真实配图题');const help=await rpc('learning:coach',[{trainingId:draft.id,questionKey:draft.questions[index].questionId||draft.id+':'+index,problem:'看图数数时担心漏掉或看错方向',prompt:'请给一个提示和核验方法，不直接给出答案'}]);assert.equal(help.visualInput,true);assert.ok(help.advice.length>10);report.visualTutor={engine:help.engine,model:help.model,visualInput:help.visualInput,advice:help.advice};console.log(JSON.stringify({visualTutor:report.visualTutor}));}
    result.passed=true;
   }catch(error){result={...result,topicId,elapsedMs:Date.now()-start,passed:false,error:error.message};}
   report.results.push(result);console.log(JSON.stringify(result));await fs.writeFile(path.join(output,'result.json'),JSON.stringify(report,null,2));
  }
  if(!tutorOnly&&!requestedTopics){const unknown=await rpc('training:prepare-checked',[{topicId:'cnm_p014',mode:'ai',count:3}]);assert.notEqual(unknown.quality.state,'passed');report.unsupportedState=unknown.quality.state;}
  report.passed=report.results.every(r=>r.passed);console.log(JSON.stringify({passed:report.passed,output}));if(!report.passed)process.exitCode=1;
 }finally{await fs.writeFile(path.join(output,'result.json'),JSON.stringify(report,null,2));await server?.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
