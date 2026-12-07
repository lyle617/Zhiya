// Explicit live-provider measurement: repeat AI short-practice generation and report how often the quality gate blocks it, and why.
// Usage: node scripts/measure-practice-block-rate.cjs --env <server env file> [--topics cnm_p010,cnm_p013] [--runs 20] [--count 3] [--concurrency 3] [--presentation auto]
// Uses synthetic practice contexts only. No server, tenant, account or family data is started, read or written.
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {parseEnv}=require('node:util');
const taxonomy=require('../core/taxonomy.cjs');
const {buildPracticeContext}=require('../core/practice-context.cjs');
const {prepareCheckedPractice}=require('../core/ai-practice-service.cjs');
const {completeWithPi}=require('../core/pi-runtime.cjs');
const {PdfService}=require('../lib/pdf.cjs');
const {sub2apiModelSettings}=require('../lib/sub2api-model.cjs');

const SUPPORTED=['cnm_p001','cnm_p003','cnm_p006','cnm_p010','cnm_p013'];
const option=(name,fallback)=>{const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1];};
const short=(text,n=240)=>String(text||'').replace(/\s+/g,' ').trim().slice(0,n);

function summarize(rows){
 const done=rows.filter(r=>r.state||r.error);
 const n=done.length,count=s=>done.filter(r=>r.state===s).length;
 const issues={};
 for(const r of done)for(const i of r.issues||[])if(i.status==='fail'){issues[i.name]=(issues[i.name]||0)+1;}
 for(const r of done)if(r.group?.status==='fail')issues.group=(issues.group||0)+1;
 const avg=key=>n?Math.round(done.reduce((s,r)=>s+(r[key]||0),0)/n*10)/10:0;
 return {runs:n,passed:count('passed'),needs_review:count('needs_review'),blocked:count('blocked'),errors:done.filter(r=>r.error).length,
  blockRate:n?Math.round(count('blocked')/n*1000)/10:0,firstPassRate:n?Math.round(done.filter(r=>r.state==='passed'&&!r.repairRounds).length/n*1000)/10:0,
  repairedThenPassed:done.filter(r=>r.state==='passed'&&r.repairRounds>0).length,avgSeconds:Math.round(avg('elapsedMs')/100)/10,avgCalls:avg('calls'),failedChecks:issues};
}

async function main(){
 const envFile=option('--env');
 if(!envFile)throw new Error('请显式提供 --env 服务端配置文件，测试只使用合成出题上下文');
 const env=parseEnv(await fs.readFile(path.resolve(envFile),'utf8'));
 if(!env.SUB2API_API_KEY||!env.SUB2API_BASE_URL)throw new Error('服务端配置缺少 Sub2API 地址或 Key');
 const topics=option('--topics',SUPPORTED.join(',')).split(','),runs=Number(option('--runs','20')),count=Number(option('--count','3'));
 const concurrency=Number(option('--concurrency','3')),presentation=option('--presentation','auto');
 assert.ok(topics.every(t=>SUPPORTED.includes(t)),'只支持 '+SUPPORTED.join(','));
 assert.ok(Number.isInteger(runs)&&runs>=1&&runs<=100);assert.ok(Number.isInteger(count)&&count>=3&&count<=6);
 assert.ok(Number.isInteger(concurrency)&&concurrency>=1&&concurrency<=6);assert.ok(['auto','visual','symbolic'].includes(presentation));
 const ai=sub2apiModelSettings(env.SUB2API_MODEL);
 await fs.mkdir(path.resolve(__dirname,'../artifacts'),{recursive:true});
 const output=await fs.mkdtemp(path.resolve(__dirname,'../artifacts/practice-block-rate-'));
 const report={date:new Date().toISOString(),model:ai.model,data:'synthetic practice contexts only',topics,runsPerTopic:runs,count,presentation,concurrency,summary:{},byTopic:{},results:[]};
 const save=async()=>{
  report.summary=summarize(report.results);
  for(const t of topics)report.byTopic[t]={name:taxonomy.getTopic(t)?.name,...summarize(report.results.filter(r=>r.topicId===t))};
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(report,null,2));
 };
 // Round-robin across topics so a partial run still covers every topic.
 const jobs=[];for(let run=1;run<=runs;run++)for(const topicId of topics)jobs.push({topicId,run});
 let next=0;
 async function worker(){
  while(next<jobs.length){
   const {topicId,run}=jobs[next++],start=Date.now(),phases={};
   const row={topicId,run};
   const pdf=new PdfService();
   try{
    const context=await buildPracticeContext({topicId,mode:'ai',presentation,count,includeZero:false},{taxonomy,studentId:'synthetic-block-rate'});
    const result=await prepareCheckedPractice({context},{
     complete:input=>{phases[input.phase]=(phases[input.phase]||0)+1;return completeWithPi({...input,baseUrl:env.SUB2API_BASE_URL,apiKey:env.SUB2API_API_KEY,...ai,allowInsecureHttp:env.SUB2API_BASE_URL.startsWith('http:')});},
     rasterizeFigure:svg=>pdf.rasterizeFigure(svg)
    });
    const q=result.quality;
    Object.assign(row,{state:q.state,actual:result.actualCount,shortage:result.shortage,calls:result.calls,repairRounds:result.repairRounds,
     ...(q.repairIssue?{repairIssue:q.repairIssue}:{}),group:q.group&&{status:q.group.status,reason:short(q.group.reason)},
     issues:q.items.flatMap((item,i)=>item.checks.filter(c=>c.status!=='pass').map(c=>({question:i+1,name:c.name,status:c.status,reason:short(c.reason)}))),
     questions:result.questions.map(x=>({prompt:short(x.prompt,300),answer:short(x.answer,120),figure:Boolean(x.figure)}))});
   }catch(error){row.error=short(error.message,300);}
   finally{await pdf.close().catch(()=>{});}
   Object.assign(row,{phases,elapsedMs:Date.now()-start});
   report.results.push(row);
   console.log(JSON.stringify({topicId,run,state:row.state||'error',repairs:row.repairRounds,calls:row.calls,seconds:Math.round(row.elapsedMs/1000),...(row.error?{error:row.error}:{})}));
   await save();
  }
 }
 process.on('SIGINT',()=>{save().finally(()=>process.exit(130));});
 await Promise.all(Array.from({length:Math.min(concurrency,jobs.length)},worker));
 await save();
 console.log(JSON.stringify({summary:report.summary,output}));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
