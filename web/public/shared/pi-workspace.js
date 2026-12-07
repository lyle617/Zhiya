(function(root){
 'use strict';
 const targets={review:'piReviewProgress',practice:'piPracticeProgress',connection:'piConnectionProgress',coach:'knowledgePiProgress',mapping:'knowledgeMappingProgress',weekly:'weeklyAiProgress'};
 const badges={review:'aiReviewTaskState',practice:'aiPracticeTaskState',coach:'aiCoachTaskState',mapping:'aiMappingTaskState'};
 const practicePhase={generate:'AI 正在出题',solve:'AI 正在独立解题',audit:'AI 正在验收数学和教学质量',regenerate:'AI 正在重新生成退回的题目'};
 const labels={pending:'处理中',complete:'已完成',rejected:'候选未通过',failed:'请求失败'};
 const actions={revise:'AI 修订',replace:'自动修题',recheck:'复核原题'};
 const active=new Map();let epoch=0;
 function text(box,selector,value){const node=box.querySelector(selector);if(node.textContent!==value)node.textContent=value;}
 function feedback(box,{state,title,message,startedAt,finishedAt,phase,action,checked,total,attempt,maxAttempts}){
  if(!box)return;
  box.hidden=false;box.dataset.state=state;
  if(!box.firstElementChild){
   box.innerHTML='<div class="ai-progress-head"><strong></strong><small class="pi-elapsed" aria-hidden="true"></small></div><p></p><progress aria-label="AI 处理进度"></progress><small class="ai-progress-phase"></small>';
  }
  text(box,'strong',title||labels[state]);text(box,'p',message||'');
  const time=box.querySelector('.pi-elapsed');time.dataset.startedAt=startedAt||'';time.dataset.finishedAt=finishedAt||'';tick(box);
  const stage=box.querySelector('.ai-progress-phase');stage.hidden=!action||state!=='pending';if(!stage.hidden)text(box,'.ai-progress-phase',actions[action]+(phase?' · '+({generate:'准备候选',regenerate:'重做候选',solve:'独立解题',audit:'质量验收'}[phase]||''):'')+(attempt&&maxAttempts?' · 第 '+attempt+' / '+maxAttempts+' 轮':''));
  const bar=box.querySelector('progress');bar.hidden=state!=='pending';
  if(Number.isFinite(checked)&&Number.isFinite(total)&&total>0){bar.max=total;bar.value=checked;}else bar.removeAttribute('value');
 }
 function tick(box){const time=box.querySelector('.pi-elapsed');if(!time||!time.dataset.startedAt)return;const duration=Math.max(0,Math.floor(((Number(time.dataset.finishedAt)||Date.now())-Number(time.dataset.startedAt))/1000));text(box,'.pi-elapsed',(time.dataset.finishedAt?'耗时 ':'已等待 ')+duration+' 秒');}
 function paintJob(box,job){
  const message=job.state==='rejected'?'已保留原题。'+(job.message||'请核对验收结果。'):job.message||({pending:practicePhase[job.phase]||'已收到请求，正在准备',complete:job.action==='recheck'?'原题复核已完成，请核对草稿。':'题目已更新，请核对草稿。',failed:'请求暂未完成，请重试。'}[job.state]);
  feedback(box,{...job,message,title:job.state==='rejected'&&job.action==='recheck'?'原题复核未通过':undefined});
 }
 function paintReviewJob(job,pageCount,draft){
  const box=document.getElementById(targets.review);
  const status={pending:'pending',complete:'success',failed:'error'}[job.state];
  const progress=job.progress||{};
  let message=job.message||'AI 正在分析 '+pageCount+' 页作答';
  if(job.state==='pending'&&progress.phase==='textbooks')message='正在核对教材出处和配套答案 · 已处理 '+progress.completed+' / '+progress.requested+' 题';
  if(job.state==='pending'&&progress.phase==='verify')message='正在核验 '+progress.requested+' 道疑难题';
  if(job.state==='complete'){
   const rows=draft?.review||[], pending=rows.filter(row=>row.result==='待核对').length;
   message='已保存 '+rows.length+' 题 AI 草稿。'+(pending?'其中 '+pending+' 题待核对。':'');
  }
  feedback(box,{...job,state:status,title:labels[job.state],message,checked:progress.phase==='textbooks'?progress.completed:undefined,total:progress.requested});
  const badge=document.getElementById(badges.review);if(badge)badge.textContent=labels[job.state];
 }
 function paint(kind,status,message,elapsed,box){
  if(box){const now=Date.now();feedback(box,{state:status,title:{pending:labels.pending,success:labels.complete,error:labels.failed}[status],message,startedAt:now-elapsed*1000,finishedAt:status==='pending'?null:now});}
  const badge=document.getElementById(badges[kind]);if(badge)badge.textContent={pending:'处理中',success:'已完成',error:'可重试'}[status];
 }
 async function run(kind,task,{pending='正在等待模型返回',success=()=> '已完成，请核对结果。',host=document.getElementById(targets[kind])}={}){
  if(active.has(kind))throw new Error('AI 正在处理，请等待当前任务完成。');
  const token={started:Date.now(),epoch,box:host};active.set(kind,token);
  const elapsed=()=>Math.floor((Date.now()-token.started)/1000);
  paint(kind,'pending',pending,0,token.box);
  const timer=setInterval(()=>{if(active.get(kind)===token&&token.box)tick(token.box);},1000);
  try{const result=await task((message,progress)=>{if(active.get(kind)===token&&token.box?.isConnected)feedback(token.box,{state:'pending',message,startedAt:token.started,...progress});});if(token.epoch!==epoch||active.get(kind)!==token)throw Object.assign(new Error('当前资料已切换，AI 旧结果已丢弃'),{code:'PI_STALE'});paint(kind,'success',success(result),elapsed(),token.box);return result;}
  catch(error){if(token.epoch===epoch&&active.get(kind)===token)paint(kind,'error',(error.message||'服务暂不可用')+'。保留当前内容，点击上方操作按钮可重试。',elapsed(),token.box);throw error;}
  finally{clearInterval(timer);if(active.get(kind)===token)active.delete(kind);}
 }
 function clear(kind){active.delete(kind);const node=document.getElementById(targets[kind]);if(node){node.hidden=true;node.replaceChildren();}}
 function reset(){epoch++;active.clear();for(const id of Object.values(targets)){const node=document.getElementById(id);if(node){node.hidden=true;node.replaceChildren();}}for(const id of Object.values(badges)){const node=document.getElementById(id);if(node)node.textContent='待使用';}}
 root.PiWorkspace={run,reset,clear,practicePhase,paintJob,paintReviewJob,labels,tick};
})(window);
