(function(root){
 'use strict';
 // 孩子在线作答（一屏一题）、分级提示、讲给 AI 听，以及学情 / 我的成长页面。
 // 判对错、掌握判定和统计数字都由服务端程序完成，这里只负责展示和提交。
 const $=id=>document.getElementById(id);
 const E=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
 const isChild=()=>document.documentElement.dataset.lanRole==='child';
 const CONFIDENCE=[[1,'😟','没把握'],[2,'🙂','有点把握'],[3,'😄','很有把握']];
 const HINT_LABELS={1:'读懂题目',2:'想想方向',3:'看个例题'};
 const PRACTICE_ACTIONS={
  checkPractice:{message:result=>result.message},
  practiceHint:{message:result=>result.fallback?'先看看这个提示。':'看看提示，再试一次。',waiting:'AI 正在准备提示'},
  explainPractice:{message:()=>'谢谢你讲给我听！',waiting:'AI 正在听你讲想法'},
  skipPractice:{message:()=>''}
 };
 let options=null,epoch=0,growthEpoch=0,practice=null,growth=null,growthLoading=null,growthAgain=false;
 const readButton=label=>root.ReadAloud?root.ReadAloud.button(label):'';
 function weekOf(day){const date=new Date(day+'T12:00:00Z');date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);return date.toISOString().slice(0,10);}
 function toast(message){options?.toast?.(message);}
 function panelOf(index){return document.querySelector('.coach-panel[data-coach-index="'+index+'"]');}
 function navigate(id){options?.navigate?.(id);}

 function mount(value){
  options=value;
  document.addEventListener('click',onClick);
  document.addEventListener('submit',onSubmit);
  document.addEventListener('change',onChange);
  document.addEventListener('input',event=>{
   const input=event.target;
   const form=input.closest?.('[data-coach-report-confirm]');
   if(form&&input.name==='childMessage')setReportText(growth?.studentId,form.dataset.coachReportConfirm,input.value);
  });
  return api;
 }
 function clearStage(){
  document.querySelectorAll('.coach-panel').forEach(node=>node.remove());
  $('coachProgress')?.remove();$('coachDone')?.remove();
  const list=$('trainingDetailQuestions');
  if(list){delete list.dataset.coachStep;list.hidden=false;list.querySelectorAll('[data-coach-current]').forEach(row=>row.removeAttribute('data-coach-current'));}
 }
 function reset(){
  epoch++;growthEpoch++;practice=null;growth=null;growthLoading=null;growthAgain=false;
  clearStage();
  if($('growthBody'))$('growthBody').innerHTML='<p class="muted">正在读取…</p>';
  for(const id of ['homeGrowthSummary','homeChildReview'])if($(id))$(id).textContent='正在读取…';
  if($('homeChildChips'))$('homeChildChips').hidden=true;
 }

 // ---------- 在线作答：一屏一题 ----------
 async function renderPractice(training){
  const token=++epoch;practice=null;
  clearStage();
  if(training?.status!=='approved')return;
  let state;
  try{state=await options.desktop.practiceState({trainingId:training.id});}
  catch(error){if(token===epoch)toast('读取练习进度失败：'+(error.message||'请重试'));return;}
  if(token!==epoch||options.getTraining()?.id!==training.id)return;
  practice={training,progress:state.progress,items:new Map(state.items.map((item,index)=>[index,item])),current:0,done:false,pending:new Map(),sending:new Set()};
  if(isChild()){practice.pending=readPending(practice);savePending(practice);}
  document.querySelectorAll('#trainingDetailQuestions > .practice-review-item').forEach((row,index)=>{
   if(!practice.items.has(index))return;
   const panel=document.createElement('section');panel.className='coach-panel';panel.dataset.coachIndex=index;
   panel.setAttribute('aria-label','第 '+(index+1)+' 题作答');row.append(panel);
   if(isChild())paint(index);
   else {
    const item=practice.items.get(index);
    panel.textContent=!item.format||state.progress.wholePaper?paperLabel():item.solved?(hintUsed(item)?'看提示后做对':'独立做对'):item.skipped?'已跳过，待继续':item.attempts.length?'已尝试，待继续':item.hintLevel?'已看提示，待继续':'待作答';
   }
  });
  if(!isChild())return;
  practice.current=state.progress.resumeIndex??0;
  practice.done=state.progress.complete||state.progress.status==='awaiting_review';
  stage();summarise();
  if(practice.pending.size)void resumePending(practice);
 }
 const hintUsed=item=>Boolean(item.attempts.find(attempt=>attempt.result==='correct')?.hintLevel);
 function paperLabel(){
  return ({needed:'写在纸上，做完拍照交给家长',submitted:'照片已交，等家长批阅',graded:'家长已批阅纸上作答'})[practice?.progress.paperStatus]||'写在纸上';
 }
 function stage(){
  const list=$('trainingDetailQuestions');if(!list||!practice)return;
  const keys=[...practice.items.keys()];
  list.dataset.coachStep='true';
  list.querySelectorAll(':scope > .practice-review-item').forEach((row,index)=>row.toggleAttribute('data-coach-current',index===practice.current));
  let bar=$('coachProgress');
  if(!bar){bar=document.createElement('div');bar.id='coachProgress';bar.className='coach-progress';list.before(bar);}
  let done=$('coachDone');
  if(!done){done=document.createElement('section');done.id='coachDone';done.className='coach-done';done.setAttribute('aria-live','polite');list.before(done);}
  const position=keys.indexOf(practice.current)+1;
  bar.innerHTML='<strong>第 '+position+' / '+keys.length+' 题</strong><span class="coach-dots" aria-hidden="true">'+keys.map(i=>'<span class="'+[practice.items.get(i).solved?'on':'',i===practice.current?'now':''].join(' ').trim()+'"></span>').join('')+'</span>';
  bar.hidden=practice.done;list.hidden=practice.done;done.hidden=!practice.done;
  done.innerHTML=practice.done?doneHtml():'';
 }
 function doneHtml(){
  const items=[...practice.items.values()],online=items.filter(item=>item.format);
  const rows=items.map((item,index)=>{
   let kind='todo',text='还没做对，等会儿和家长一起看';
   if(!item.format||practice.progress.wholePaper){kind='paper';text=paperLabel();}
   else if(item.solved&&!hintUsed(item)){kind='ok';text='✓ 自己做对';}
   else if(item.solved){kind='sky';text='✓ 看了提示后做对';}
   else if(item.skipped){text='已跳过，下次接着做';}
   return '<li class="coach-result '+kind+'"><span>第 '+(index+1)+' 题</span><strong>'+text+'</strong></li>';
  }).join('');
  const allSolved=practice.progress.complete||(online.length===items.length&&online.every(item=>item.solved));
  const waiting=practice.progress.status==='awaiting_review';
  const paperRemaining=practice.progress.paperStatus==='needed'&&online.every(item=>item.solved);
  const title=allSolved?items.length+' 道题做完啦！':waiting?'照片交好啦！':paperRemaining?'接下来做纸上的题':'这组练习先到这里';
  return '<div class="coach-done-mark" aria-hidden="true">🎉</div><h1 tabindex="-1">'+title+'</h1>'+
   '<p class="coach-done-lead">'+(allSolved?'认真做完一整组，真不错。':waiting?'等家长看完，就能回来查看结果。':paperRemaining?'纸上的题写完后，拍照交给家长。':'剩下的题可以接着做。')+'</p>'+
   '<ul class="coach-results">'+rows+'</ul>'+
   (online.some(item=>item.solved&&hintUsed(item))?'<p class="coach-note">看了提示的题，过几天会再请你试一次。</p>':'')+
   '<div class="coach-done-actions"><button class="btn primary xl" type="button" data-coach-home>回到今天</button><button class="btn ghost" type="button" data-coach-review>'+(!allSolved&&!waiting?'接着做':'再看一遍')+'</button></div>';
 }
 function go(direction){
  if(!practice)return;
  const keys=[...practice.items.keys()],at=keys.indexOf(practice.current);
  if(direction<0){if(at>0)practice.current=keys[at-1];}
  else if(at<keys.length-1)practice.current=keys[at+1];
  else practice.done=true;
  stage();
  const target=practice.done?$('coachDone')?.querySelector('h1'):panelOf(practice.current)?.closest('.practice-review-item');
  window.scrollTo({top:0,behavior:'instant'});
  if(target){if(!target.hasAttribute('tabindex'))target.setAttribute('tabindex','-1');target.focus({preventScroll:true});}
 }
 function answerField(format,question,index,wrong){
  if(format==='choice')return '<fieldset class="coach-options"><legend>选一个答案</legend>'+(question.choices||[]).map(choice=>'<label><input type="radio" name="answer" value="'+E(choice.key)+'"> '+E(choice.key)+'</label>').join('')+'</fieldset>';
  if(format==='judgment')return '<fieldset class="coach-options"><legend>这句话对不对？</legend><label><input type="radio" name="answer" value="对"> 对 ✓</label><label><input type="radio" name="answer" value="错"> 错 ✗</label></fieldset>';
  return '<label class="coach-field" for="coachAnswer'+index+'">我的答案</label><input class="field coach-input'+(wrong?' warn':'')+'" id="coachAnswer'+index+'" name="answer" inputmode="decimal" autocomplete="off" maxlength="20" placeholder="写一个数">';
 }
 function stepNav(index,ready){
  const keys=[...practice.items.keys()],at=keys.indexOf(index),last=at===keys.length-1;
  return '<div class="coach-step-nav">'+(at>0?'<button class="btn ghost" type="button" data-coach-go="prev">← 上一题</button>':'<span></span>')+
   '<button class="btn'+(ready?' primary':' ghost')+'" type="button" data-coach-go="next">'+(ready?(last?'做完了 →':'下一题 →'):(last?'先做到这里':'先做下一题'))+'</button></div>';
 }
 function paint(index){
  const panel=panelOf(index);if(!panel||!practice)return;
  const item=practice.items.get(index),question=practice.training.questions[index]||{};
  const help=panel.parentElement.querySelector('[data-knowledge-training-help]');
  if(!item.format||practice.progress.wholePaper){if(help)help.hidden=false;panel.innerHTML='<p class="coach-paper">'+paperLabel()+'。</p>'+stepNav(index,true);return;}
  if(help)help.hidden=true;
  const attempts=item.attempts||[],last=attempts.at(-1),hints=item.hints||[],solved=Boolean(item.solved);
  const wrong=!solved&&Boolean(last);
  const message=panel.dataset.message||(solved?(hintUsed(item)?'做对了！这次用了提示，下次试试自己做。':'做对了！你是自己想出来的。'):'');
  let html='';
  if(!solved){
   html+='<form class="coach-answer" data-coach-form="'+index+'">';
   if(!attempts.length)html+='<fieldset class="coach-confidence"><legend>做之前想一想：你有多大把握？</legend>'+CONFIDENCE.map(([value,face,label])=>'<label><input type="radio" name="confidence" value="'+value+'"><span aria-hidden="true">'+face+'</span> '+label+'</label>').join('')+'</fieldset>';
   html+='<div class="coach-answer-row">'+answerField(item.format,question,index,wrong)+'<button class="btn primary xl" type="submit">'+(attempts.length?'再试一次':'检查答案')+'</button></div></form>';
  }
  const feedbackClass=solved?' ok':wrong?' again':'';
  const feedback=wrong&&message?'<strong>🤔 再想想～</strong> '+E(message):solved&&message?'<strong>🎉</strong> '+E(message):E(message);
  html+='<p class="coach-feedback'+feedbackClass+'" role="status" aria-live="polite" data-coach-feedback>'+feedback+'</p><div class="pi-progress" data-coach-ai-progress role="status" hidden></div>';
  html+='<button type="button" class="btn ghost" data-coach-recover="'+index+'"'+(practice.pending.has(item.questionKey)?'':' hidden')+'>确认上次提交</button>';
  if(hints.length)html+='<ol class="coach-hints">'+hints.map(hint=>'<li class="coach-hint" data-read-scope><div class="coach-hint-head"><strong>💡 提示 '+E(hint.level)+'</strong><span class="muted">'+E(HINT_LABELS[hint.level]||'')+'</span>'+readButton('听一听')+'</div><p data-read-content>'+E(hint.text)+'</p>'+(hint.bookTitle?'<small>参考《'+E(hint.bookTitle)+'》PDF 第 '+E(hint.pdfPage)+' 页</small>':'')+'</li>').join('')+'</ol>';
  if(!solved&&(item.hintLevel||0)<3)html+='<form class="coach-hint-ask" data-coach-hint-form="'+index+'"><label>哪里卡住了？（选填）<input type="text" name="problem" maxlength="600"></label><button class="btn ghost" type="submit" data-coach-hint="'+index+'">💡 '+(item.hintLevel?'再要一个提示':'要一个提示')+'</button></form>';
  if(!solved&&item.hintLevel>=3)html+='<p class="coach-note">三个提示都看过了。可以再试一次，也可以先跳过，和家长一起想。</p>';
  else if(!solved&&attempts.length>=3)html+='<p class="coach-note">可以先做下一题，等会儿和家长一起看。</p>';
  if(solved){
   html+='<form class="coach-explain" data-coach-explain="'+index+'"><label>把你的想法讲给 AI 听<textarea name="explanation" rows="2" maxlength="600">'+E(item.explanation||'')+'</textarea></label>'+
    (hintUsed(item)?'<label>你怎么检查 AI 的提示？（选填）<textarea name="hintCheck" rows="2" maxlength="600">'+E(item.hintCheck||'')+'</textarea></label>':'')+
    '<button class="btn" type="submit">讲给 AI 听</button></form>';
   if(item.followUp)html+='<div class="coach-follow" data-read-scope><strong>AI 想问你：</strong><p data-read-content>'+E(item.followUp)+'</p>'+readButton('听一听')+'</div>';
  }
  html+=stepNav(index,solved);
  panel.innerHTML=html;
 }
 function summarise(){
  const host=$('practiceChildNext');if(!host||!practice)return;
  const items=[...practice.items.values()],online=items.filter(item=>item.format),paper=items.length-online.length;
  const solved=online.filter(item=>item.solved).length;
  const text=host.querySelector('p');
  if(text)text.textContent=(online.length?'在线题做完 '+solved+' / '+online.length+' 道。':'')+(paper?paper+' 道'+paperLabel()+'。':'');
  host.hidden=practice.progress.paperStatus!=='needed';
  if(!practice.done)stage();
 }
 function setFeedback(index,text){const node=panelOf(index)?.querySelector('[data-coach-feedback]');if(node)node.textContent=text;}
 const storageKey=active=>'workbench.practice.pending:'+active.training.studentId+':'+active.training.id;
 function readPending(active){
  try{
   const entries=JSON.parse(root.sessionStorage.getItem(storageKey(active))||'[]');
   const questions=new Map([...active.items.values()].map(item=>[item.questionKey,item.questionVersion]));
   return new Map(entries.filter(([key,operation])=>questions.has(key)&&questions.get(key)===operation.input?.questionVersion&&
    operation.input?.questionKey===key&&operation.input?.trainingId===active.training.id&&Object.hasOwn(PRACTICE_ACTIONS,operation.method)));
  }catch{return new Map();}
 }
 function savePending(active){
  try{
   if(active.pending.size)root.sessionStorage.setItem(storageKey(active),JSON.stringify([...active.pending]));
   else root.sessionStorage.removeItem(storageKey(active));
  }catch{}
 }
 function operationId(){
  const bytes=root.crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=bytes[6]&15|64;bytes[8]=bytes[8]&63|128;
  const hex=Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
  return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
 }
 function unknownOutcome(error){return !error.status||error.status>=500||error.status===401;}
 async function resumePending(active){
  for(const [index,item] of active.items){
   if(practice!==active)return;
   if(active.pending.has(item.questionKey))await call(null,index);
  }
 }
 async function call(control,index,method,fields={}){
  const active=practice,item=active?.items.get(index);
  if(!item||active.sending.has(item.questionKey))return;
  const token=epoch,trainingId=active.training.id,key=item.questionKey;
  let operation=active.pending.get(key);
  if(!operation){
   if(!method)return;
   operation={method,input:{trainingId,questionKey:key,questionVersion:item.questionVersion,operationId:operationId(),...fields}};
   active.pending.set(key,operation);savePending(active);
  }
  const {message,waiting}=PRACTICE_ACTIONS[operation.method];
  const buttons=control?(control.matches('form')?[...control.querySelectorAll('button')]:[control]):[];
  const recover=panelOf(index)?.querySelector('[data-coach-recover]');
  if(recover)recover.hidden=true;
  buttons.forEach(button=>{button.disabled=true;});
  active.sending.add(key);
  const request=()=>options.desktop[operation.method](operation.input);
  const send=async()=>{
   try{return await request();}
   catch(error){
    if(!unknownOutcome(error)||error.status===401||root.navigator?.onLine===false||token!==epoch)throw error;
    return request();
   }
  };
  try{
   const result=waiting&&root.PiWorkspace?await root.PiWorkspace.run('practice-coach:'+trainingId+':'+index,send,{pending:waiting,success:message,host:panelOf(index)?.querySelector('[data-coach-ai-progress]')}):await send();
   active.pending.delete(key);savePending(active);
   if(token!==epoch||practice?.training.id!==trainingId)return;
   const next={...practice.items.get(index)};
   for(const [key,value] of Object.entries(result))if(value!==undefined&&!['result','message','level','hint','fallback','preview'].includes(key))next[key]=value;
   if(result.result==='manual')next.format=null;
   practice.items.set(index,next);
   const panel=panelOf(index);if(panel)panel.dataset.message=message(result)||'';
   paint(index);summarise();
   const progress=await options.onProgress?.(trainingId);
   if(token!==epoch||practice?.training.id!==trainingId)return;
   if(progress?.status){practice.progress=progress;summarise();if(practice.done)stage();}
   return operation.method;
  }catch(error){
   if(!unknownOutcome(error)){active.pending.delete(key);savePending(active);}
   if(token!==epoch)return;
   if(active.pending.has(key)){
    if(recover)recover.hidden=false;
    setFeedback(index,'上次提交还未确认。');
   }else if(!waiting)setFeedback(index,error.message||'请重试');
  }finally{
   active.sending.delete(key);
   buttons.forEach(button=>{if(button.isConnected)button.disabled=false;});
  }
 }

 // ---------- 学情 / 我的成长 ----------
 // 切页、后台刷新和作答后都会请求学情；正在读取时再次请求，就在这次读取结束后再读一次，避免显示旧数字。
 function loadGrowth(){
  if(!options?.desktop?.getGrowth)return Promise.resolve();
  if(growthLoading){growthAgain=true;return growthLoading;}
  const token=growthEpoch;
  growthLoading=(async()=>{
   try{
    do{growthAgain=false;const data=await options.desktop.getGrowth();if(token!==growthEpoch)return;growth=data;}while(growthAgain);
    renderGrowth();renderHome();
   }catch(error){
    if(token!==growthEpoch)return;
    const host=$('growthBody');
    if(host){
     if(!growth)host.replaceChildren();
     let notice=host.querySelector('[data-growth-load-error]');
     if(!notice){notice=document.createElement('p');notice.className='muted';notice.dataset.growthLoadError='true';notice.setAttribute('role','status');host.prepend(notice);}
     notice.textContent='读取学情失败：'+(error.message||'请重试');
    }
   }finally{if(token===growthEpoch)growthLoading=null;}
  })();
  return growthLoading;
 }
 function renderHome(){
  if(!growth)return;
  if(isChild()){
   options?.onChildHomeGrowth?.(growth);
   return;
  }
  const node=$('homeGrowthSummary');
  if(node)node.innerHTML='<span class="home-stat"><strong>'+E(growth.streak)+'</strong> 天连续练习</span><span class="home-stat"><strong>'+E(growth.independentCorrect)+'</strong> 次不靠帮助做对</span><span class="home-stat"><strong>'+E(growth.assistedCorrect)+'</strong> 次求助后做对</span>'+(growth.reviewDue?.length?'<span class="home-stat"><strong>'+E(growth.reviewDue.length)+'</strong> 个知识点今天该复习</span>':'');
 }
 const kpi=(label,value,note)=>'<div class="kpi"><span>'+E(label)+'</span><strong>'+E(value)+'</strong>'+(note?'<small>'+E(note)+'</small>':'')+'</div>';
 const list=(items,render,empty)=>items?.length?'<ul class="growth-list">'+items.map(render).join('')+'</ul>':'<p class="muted small">'+E(empty)+'</p>';
 function dots(count){return '<span class="growth-dots" aria-label="已有 '+count+' 天自己做对，共需 2 天">'+[0,1].map(i=>'<span'+(i<count?' class="on"':'')+'></span>').join('')+'</span>';}
 function renderGrowth(){
  const host=$('growthBody');if(!host||!growth)return;
  // 家长正在改「给孩子的话」时，后台刷新不覆盖输入。
  const editing=host.contains(document.activeElement)&&document.activeElement.matches('textarea,input');
  if(editing){host.dataset.stale='true';return;}
  delete host.dataset.stale;
  host.innerHTML=isChild()?childView(growth):parentView(growth);
  host.removeAttribute('aria-busy');
 }
 function learningChanges(g){
  const improved=g.assistedToIndependent||[];
  return (g.diagnosisAttempts||g.selfStudyAttempts?'<section class="surface panel"><h2>自主学习记录</h2><p>知识点自学 '+E(g.selfStudyAttempts||0)+' 次作答 · 诊断 '+E(g.diagnosisAttempts||0)+' 次作答</p></section>':'')+
   (improved.length?'<section class="surface panel"><h2>从用过帮助到自己做对</h2>'+list(improved,item=>'<li><span>'+E(item.name)+'</span><small>'+E(item.assistedDay)+' 看过提示或参考 · '+E(item.independentDay)+' 自己做对</small></li>','')+'</section>':'');
 }
 function childView(g){
  return '<div class="kpi-row">'+kpi('连续练习',g.streak+' 天')+kpi('自己做对',g.independentCorrect+' 次')+kpi('学会了',g.masteredCount+' 个本领')+'</div>'+
   (g.message?'<section class="surface panel growth-message" data-read-scope><h2>家长想对你说</h2><p data-read-content>'+E(g.message.text)+'</p>'+readButton('听一听')+'</section>':'')+
   learningChanges(g)+'<section class="surface panel"><h2>今天来复习</h2>'+list(g.reviewDue,topic=>'<li>'+E(topic.name)+'</li>','今天没有要复习的知识点。')+'</section>'+
   '<section class="surface panel"><h2>正在学</h2>'+list(g.learning,topic=>'<li><span>'+E(topic.name)+'</span>'+dots(topic.independentOccasions)+'</li>','还没有正在学的知识点。')+
   '<p class="muted small">在两个不同的日子自己做对，就算学会啦。</p></section>'+
   '<section class="surface panel"><h2>已经学会</h2>'+list(g.mastered,topic=>'<li>'+E(topic.name)+' ⭐</li>','继续练习，很快就会有。')+'</section>'+
   '<section class="surface panel"><h2>以前错、现在会了</h2>'+list(g.turnedAround,item=>'<li><span>'+E(item.prompt||item.name)+'</span><small class="muted">'+E(item.name)+'</small></li>','做错没关系，再试一次就会出现在这里。')+'</section>'+
   '<div class="toolbar"><button class="btn" type="button" data-coach-nav="s5">去错题再练</button></div>';
 }
 const dailyMeasures=[['independentCorrect','独立做对'],['assistedCorrect','借助后做对'],['practiceWrong','练习做错'],['selfAssessed','对照参考自评'],['paperCorrect','纸面做对'],['paperWrong','纸面做错'],['paperPending','纸面待核对']];
 function charts(numbers){
  if(!numbers?.daily)return '';
  const peak=Math.max(1,...numbers.daily.map(row=>dailyMeasures.reduce((n,[key])=>n+(row[key]||0),0)));
  const rows=numbers.daily.map(row=>{
   const counts=dailyMeasures.filter(([key])=>row[key]>0);
   const label=counts.map(([key,title])=>title+' '+row[key]+' 题').join('，');
   const bars=counts.map(([key,title])=>'<span class="weekly-segment '+key+'" style="flex-grow:'+Number(row[key])+'" title="'+E(title+' '+row[key]+' 题')+'"></span>').join('');
   const total=counts.reduce((n,[key])=>n+(row[key]||0),0);
   return '<li><time datetime="'+E(row.day)+'">'+E(row.day.slice(5))+'</time><div class="weekly-track"><div class="weekly-stack" style="width:'+Math.round(total*100/peak)+'%">'+bars+'</div></div><span>'+E(total)+' 题</span><small>'+E(label||'无已记录题目')+(row.pendingSubmissions?' · 待批 '+E(row.pendingSubmissions)+' 份':'')+'</small></li>';
  }).join('');
  const topics=numbers.topicProgress||[];
  return '<section class="weekly-chart"><h3>每日作答</h3><p class="muted small">同一天的同一道题，按最后一次作答计一题。</p><ul class="weekly-days">'+rows+'</ul></section>'+
   '<section class="weekly-chart"><h3>知识点进展</h3><p class="muted small">上次做错后，截至周末独立做对的天数，满两天达标。</p>'+
   (topics.length?'<ul class="weekly-topics">'+topics.map(t=>'<li><span>'+E(t.name)+'</span><progress max="2" value="'+E(t.independentDays)+'" aria-label="'+E(t.name)+'"></progress><span>'+E(t.independentDays)+' / 2 天</span></li>').join('')+'</ul>':'<p class="muted small">本周还没有已判定并关联知识点的作答。</p>')+'</section>';
 }
 function identifiable(item){return item&&(item.questionKey||item.questionNo&&item.prompt);}
 function evidenceRow(item){
  const source=item.answerId||item.trainingId;
  const results=item.result==='已自评'?'对照参考自评':item.result==='待核对'?'待核对':item.result==='错'?'做错':item.assisted?'借助后做对':item.source==='作业'?'纸面做对':'独立做对';
  const links=(item.textbookRefs||[]).filter(p=>/^[a-f0-9]{64}$/.test(p.bookId)&&Number.isSafeInteger(p.pdfPage)&&p.pdfPage>0).map(p=>{
   const label={source:'作答原题页',answer:'配套参考页',related:'相关讲解'}[p.relation];
   return label?'<a target="_blank" rel="noopener" href="/api/textbooks/'+p.bookId+'/pages/'+p.pdfPage+'">'+label+' · '+E(p.title)+' · PDF 第 '+p.pdfPage+' 页'+(p.itemNo?' · 第 '+E(p.itemNo)+' 题':'')+'</a>':'';
  }).join(' ');
  return '<li><strong>'+E(item.ref)+'</strong> '+E([item.day,item.source,item.topic,results].filter(Boolean).join(' · '))+'<br>'+E(item.prompt||'')+' '+(source&&identifiable(item)?'<button type="button" class="btn small-btn" data-action="'+(item.answerId?'open-answer-report':'open-training')+'" data-id="'+E(source)+'" data-question-key="'+E(item.questionKey||'')+'" data-question-no="'+E(item.questionNo||'')+'" data-cited-prompt="'+E(item.prompt||'')+'">查看'+E(item.source)+' · 第 '+E(item.questionNo||'?')+' 题</button>':'')+' '+links+'</li>';
 }
 function reportDetails(numbers,report,live=numbers){
  if(!numbers)return '';
  const evidence=numbers.evidence||[],cited=new Set(report?.citations||[]);
  const suggested=(numbers.topicProgress||[]).find(topic=>topic.topicId===numbers.suggestion?.topicId&&topic.refs.includes(numbers.suggestion.ref)&&cited.has(numbers.suggestion.ref));
  const source=evidence.find(e=>e.ref===numbers.suggestion?.ref);
  const observations=numbers.observations?.length?numbers.observations.map(o=>'<details><summary>'+E(o.summary)+' 查看依据</summary><ul class="weekly-evidence">'+evidence.filter(e=>o.refs.includes(e.ref)).map(evidenceRow).join('')+'</ul></details>').join(''):
   (report?'<p>'+E(report.narrative||'')+'</p>':'')+(cited.size?'<details><summary>AI 观察依据</summary><ul class="weekly-evidence">'+evidence.filter(e=>cited.has(e.ref)).map(evidenceRow).join('')+'</ul></details>':'');
  const rows=live?.evidence||[];
  const engagement=live?.selfStudyAttempts||live?.diagnosisAttempts?'<p>本周自学 '+E(live.selfStudyAttempts||0)+' 题次 · 诊断 '+E(live.diagnosisAttempts||0)+' 题次</p>':'';
  return engagement+charts(live)+(rows.length?'<details><summary>本周作答明细（'+rows.length+' 题次）</summary><ul class="weekly-evidence">'+rows.map(evidenceRow).join('')+'</ul></details>':'')+
   observations+(suggested&&identifiable(source)&&(source.answerId||source.trainingId)?'<p>下次短练 · '+E(suggested.name)+'</p><button type="button" class="btn" data-coach-suggest="'+E(suggested.topicId)+'" data-week="'+E(report.weekStart)+'" data-ref="'+E(source.ref)+'" data-source-id="'+E(source.answerId||source.trainingId)+'" data-question-key="'+E(source.questionKey||'')+'" data-question-no="'+E(source.questionNo||'')+'">按建议生成短练</button>':'');
 }
 function reportText(studentId,week){
  try{return studentId?root.sessionStorage.getItem('workbench.report.text:'+studentId+':'+week):null;}catch{return null;}
 }
 function setReportText(studentId,week,value){
  if(!studentId)return;
  try{
   const key='workbench.report.text:'+studentId+':'+week;
   if(value===null)root.sessionStorage.removeItem(key);
   else root.sessionStorage.setItem(key,value);
  }catch{}
 }
 function reportForm(g,week,report){
  const text=reportText(g.studentId,week)??report?.childMessage??'';
  return '<form data-coach-report-confirm="'+E(week)+'"'+(report?' data-revision="'+E(report._revision||1)+'"':' data-manual="true"')+'><label>给孩子的话<textarea name="childMessage" rows="3" maxlength="300" required>'+E(text)+'</textarea></label><button class="btn primary" type="submit">确认，给孩子看</button></form>';
 }
 function reportView(g){
  const week=weekOf(g.today),reports=g.reports||[],current=reports.find(report=>report.weekStart===week);
  const numbers=g.weekly||current?.numbers;
  let html='<section class="surface panel growth-report" aria-labelledby="growthReportTitle"><div class="section-head"><h2 id="growthReportTitle">本周周报 <small class="muted">'+E(week)+' 起</small></h2>'+
   (current?.status==='confirmed'?'<span class="pill green">已确认，孩子可以看到</span>':'<button class="btn primary small-btn" type="button" data-coach-report-draft>'+(current?'重新生成草稿':'生成本周周报')+'</button>')+'</div>'+
   '<p class="muted small">数字由程序统计，AI 只写说明；给孩子的话经你确认后孩子才看得到。</p><div class="pi-progress" id="weeklyAiProgress" role="status" hidden></div>';
  if(g.weeklyPreparation==='preparing')html+='<p role="status">AI 正在准备周报，可以先看本周作答。</p>';
  else if(g.weeklyPreparation==='retry'&&!current)html+='<p role="status">周报草稿暂未生成，可以先看学习记录，或点上方按钮重试。</p>';
  html+=reportDetails(current?.numbers||numbers,current,numbers);
  if(current){
   if(numbers)html+='<p class="growth-numbers">练习 '+E(numbers.practiceAttempts??0)+' 次 · 不靠帮助做对 '+E(numbers.independentCorrect??0)+' 次 · 求助后做对 '+E(numbers.assistedCorrect??0)+' 次 · 很有把握却做错 '+E(numbers.confidentButWrong??0)+' 次</p>';
   if(current.status==='confirmed'){
    setReportText(g.studentId,week,null);
    html+='<p class="growth-child-message"><strong>给孩子的话：</strong>'+E(current.childMessage||'')+'</p>';
   }else html+=reportForm(g,week,current);
  }else html+='<details'+(reportText(g.studentId,week)?' open':'')+'><summary>自己写给孩子的话</summary>'+reportForm(g,week)+'</details>';
  const past=reports.filter(report=>report.status==='confirmed'&&report.weekStart!==week);
  if(past.length)html+='<details><summary>往期周报（'+past.length+'）</summary>'+past.map(report=>'<article class="growth-past"><h3>'+E(report.weekStart)+' 起</h3>'+reportDetails(report.numbers,report)+'<p class="muted small">给孩子的话：'+E(report.childMessage||'')+'</p></article>').join('')+'</details>';
  return html+'</section>';
 }
 function parentView(g){
  const stateLabel=topic=>topic.autoState==='mastered'?'已掌握':'还在学';
  const rows=(g.topics||[]).map(topic=>'<tr><th scope="row">'+E(topic.name)+'</th><td>'+E(Math.min(2,topic.independentOccasions))+' / 2</td><td>'+E(topic.assistedCorrect)+'</td><td>'+E(topic.wrong)+'</td><td>'+(topic.review?E((topic.review.due?'今天':topic.review.dueDate)+' · 第 '+topic.review.step+' 次'):'—')+'</td><td><select class="field" data-mastery="'+E(topic.topicId)+'" aria-label="'+E(topic.name)+' 的掌握状态">'+
   '<option value="auto"'+(topic.overridden?'':' selected')+'>自动（'+stateLabel(topic)+'）</option><option value="mastered"'+(topic.overridden&&topic.state==='mastered'?' selected':'')+'>已掌握</option><option value="learning"'+(topic.overridden&&topic.state==='learning'?' selected':'')+'>还在学</option></select></td></tr>').join('');
  return '<div class="kpi-row">'+kpi('连续练习',g.streak+' 天',g.practiceDays+' 天有练习')+kpi('不靠帮助做对',g.independentCorrect+' 次')+kpi('求助后做对',g.assistedCorrect+' 次','用了提示才做对，不算独立完成')+kpi('已掌握',g.masteredCount+' 个知识点','两个不同的日子不靠帮助做对')+kpi('今天该复习',(g.reviewDue||[]).length+' 个')+'</div>'+
   reportView(g)+learningChanges(g)+
   (g.reviewDue?.length?'<section class="surface panel"><h2>到期复习</h2>'+list(g.reviewDue,t=>'<li><span>'+E(t.name)+'</span><button type="button" class="btn small-btn" data-coach-suggest="'+E(t.topicId)+'">生成复习草稿</button></li>','')+'</section>':'')+
   '<section class="surface panel"><div class="section-head"><h2>知识点掌握</h2><button class="btn small-btn" type="button" data-coach-nav="s5">打开错题本</button></div>'+
   (rows?'<div class="table-wrap"><table class="growth-table"><thead><tr><th scope="col">知识点</th><th scope="col">不靠帮助做对的日子</th><th scope="col">求助后做对</th><th scope="col">做错</th><th scope="col">下次复习</th><th scope="col">状态</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="muted small">孩子完成练习或确认批阅后，这里会出现知识点。</p>')+
   '<p class="muted small">首次自己做对或用提示做对后，第二天可以再练。做错后按 1、3、7 天安排复习。自动判为掌握后仍保留第 7 天的复查，改为「已掌握」可取消复习。</p></section>'+
   '<section class="surface panel"><h2>以前错、现在对</h2>'+list(g.turnedAround,item=>'<li><span>'+E(item.prompt||item.name)+'</span><small class="muted">'+E(item.name)+'</small></li>','还没有。')+'</section>';
 }

 // ---------- 事件 ----------
 async function onSubmit(event){
  const form=event.target;
  if(form.matches('[data-coach-form]')){
   event.preventDefault();
   const index=Number(form.dataset.coachForm),data=new FormData(form),answer=String(data.get('answer')||'').trim();
   if(!answer){setFeedback(index,'先写下你的答案');return;}
   const item=practice?.items.get(index);if(!item)return;
   await call(form,index,'checkPractice',{answer,confidence:Number(data.get('confidence'))||null});
   if(practice?.items.get(index)?.solved)panelOf(index)?.querySelector('textarea')?.focus();
   else panelOf(index)?.querySelector('[name="answer"]')?.focus();
  }
  if(form.matches('[data-coach-hint-form]')){
   event.preventDefault();
   const index=Number(form.dataset.coachHintForm),problem=String(new FormData(form).get('problem')||'').trim();
   setFeedback(index,'AI 正在想提示…');
   await call(form,index,'practiceHint',{problem});
  }
  if(form.matches('[data-coach-explain]')){
   event.preventDefault();
   const index=Number(form.dataset.coachExplain),data=new FormData(form),item=practice?.items.get(index);if(!item)return;
   const explanation=String(data.get('explanation')||'').trim();
   if(!explanation){setFeedback(index,'先用自己的话说一说你是怎么想的');return;}
   await call(form,index,'explainPractice',{explanation,hintCheck:String(data.get('hintCheck')||'').trim()});
  }
  if(form.matches('[data-coach-report-confirm]')){
   event.preventDefault();
   const childMessage=String(new FormData(form).get('childMessage')||'').trim();
   if(!childMessage){form.querySelector('textarea').focus();return;}
   const weekStart=form.dataset.coachReportConfirm,studentId=growth?.studentId,token=growthEpoch;
   const button=form.querySelector('button');button.disabled=true;
   try{
    await options.desktop.confirmWeeklyReport({weekStart,childMessage,manual:form.dataset.manual==='true',expectedRevision:form.dataset.revision?Number(form.dataset.revision):null});
    setReportText(studentId,weekStart,null);
    if(token!==growthEpoch)return;
    toast('周报已确认，孩子可以看到给他的话了');
    form.querySelector('textarea')?.blur();
    await loadGrowth();
   }catch(error){
    if(token!==growthEpoch)return;
    toast('确认失败：'+(error.message||'请重试'));button.disabled=false;
    if(error.status===409){form.querySelector('textarea')?.blur();await loadGrowth();}
   }
  }
 }
 async function onClick(event){
  const suggestion=event.target.closest('[data-coach-suggest]');
  if(suggestion&&!isChild()){
   const token=growthEpoch,id=suggestion.dataset.coachSuggest;
   if($('practiceTopicSearch'))$('practiceTopicSearch').value='';
   await root.PracticeWorkbench.refreshTopics({topicId:id});
   if(token!==growthEpoch)return;
   if($('trainingTopic')?.value!==id){toast('无法读取建议的知识点，请重试');return;}
   root.PracticeWorkbench.setCauseRefs(id);
   const {week,ref,sourceId,questionKey,questionNo}=suggestion.dataset;
   root.PracticeWorkbench.setReviewTopic(id,week?{weekStart:week,ref,sourceId,...(questionKey?{questionKey}:{questionNo})}:null);
   $('trainingTopic').dispatchEvent(new Event('change',{bubbles:true}));
   navigate('s6');$('practiceDetails').open=true;return;
  }
  const recover=event.target.closest('[data-coach-recover]');
  if(recover){await call(recover,Number(recover.dataset.coachRecover));return;}
  const step=event.target.closest('[data-coach-go]');
  if(step&&practice){
   const index=practice.current,item=practice.items.get(index),trainingId=practice.training.id;
   if(step.dataset.coachGo==='next'&&item.format&&!item.solved&&!practice.progress.wholePaper){
    const saved=await call(step,index,'skipPractice');
    if(saved!=='skipPractice'||practice?.training.id!==trainingId||practice.current!==index)return;
   }
   go(step.dataset.coachGo==='prev'?-1:1);return;
  }
  if(event.target.closest('[data-coach-review]')&&practice){practice.done=false;practice.current=practice.progress.resumeIndex??0;stage();return;}
  if(event.target.closest('[data-coach-home]')){navigate('sHome');return;}
  const nav=event.target.closest('[data-coach-nav]');
  if(nav){navigate(nav.dataset.coachNav);return;}
  const draft=event.target.closest('[data-coach-report-draft]');
  if(draft&&growth){
   draft.disabled=true;
   try{await root.PiWorkspace.run('weekly',()=>options.desktop.draftWeeklyReport({weekStart:weekOf(growth.today)}),{pending:'AI 正在根据本周记录写周报',success:()=> '周报草稿已生成，请核对后确认。'});await loadGrowth();}
   catch{if(draft.isConnected)draft.disabled=false;}
  }
 }
 async function onChange(event){
  const select=event.target.closest?.('[data-mastery]');if(!select)return;
  select.disabled=true;
  try{const next=await options.desktop.setMastery({topicId:select.dataset.mastery,state:select.value});growth={...growth,...next};renderGrowth();renderHome();toast('已更新掌握状态');}
  catch(error){toast('更新失败：'+(error.message||'请重试'));select.disabled=false;}
 }
 const api={mount,reset,renderPractice,loadGrowth,renderGrowth,getChildHomeGrowth:()=>isChild()?growth:null};
 root.CoachingWorkbench=api;
})(window);
