(function(root){
 'use strict';
 let session=null,loading=null,generation=0,pending=0,changed=-1;const revisions={},pinned=new Set(),listeners=new Map();
 document.documentElement.dataset.lan='true';document.documentElement.dataset.aiManaged='true';
 function badge(text,kind='ready',download){
  const bar=document.getElementById('lanConnection');
  bar.dataset.state=kind;
  bar.hidden=kind==='ready'&&!download;
  bar.textContent=bar.hidden?'':text;
  if(download){
   const link=document.createElement('a');link.href=download.download;
   if(download.inline){link.target='_blank';link.rel='noopener';link.textContent='打开打印版';}
   else{link.download=download.name;link.textContent='下载 '+download.name;}
   const dismiss=document.createElement('button');dismiss.className='btn ghost small-btn';dismiss.type='button';dismiss.textContent='关闭';dismiss.onclick=()=>badge('');
   bar.append(' ',link,' ',dismiss);
  }
 }
 function renderAccount(data){
  const parent=data.role==='parent';
  for(const toggle of document.querySelectorAll('[data-family-automation]')){
   if(!toggle.dataset.saving){toggle.checked=Boolean(data.automationSettings?.[toggle.dataset.familyAutomation]);toggle.disabled=!parent;}
  }
  const photoToggle=document.getElementById('childPhotoAutoReview');
  if(photoToggle&&!photoToggle.dataset.saving){
   photoToggle.checked=data.childPhotoAutoReview===true;
   photoToggle.disabled=!parent;
  }
  const photoNotice=document.getElementById('childPhotoUploadNotice');
  if(photoNotice)photoNotice.textContent=data.automationSettings?.feedback
   ? '交照片后会请 AI 检查。能核实的题先反馈，读不清的题会请你补拍或请家长看。'
   : data.childPhotoAutoReview
   ? '交照片后，AI 会帮家长看作答。家长确认后，你就能看结果。'
   : '提交后，家长会收到你的作答照片。';
  const identity=document.getElementById('workspaceIdentity');if(identity.textContent==='正在连接…')identity.textContent=parent?data.tenantName:data.name+'的学习';
  const role=document.getElementById('workspaceRole');role.textContent=parent?'家长':'孩子';role.hidden=false;
  document.querySelectorAll('[data-label-parent]').forEach(node=>{node.textContent=parent?node.dataset.labelParent:node.dataset.labelChild;});
  document.getElementById('lanLogout').disabled=false;
  document.querySelectorAll('[data-parent-only]').forEach(element=>{element.hidden=!parent;});
  document.querySelectorAll('[data-child-only]').forEach(element=>{element.hidden=parent;});
  document.getElementById('practiceHistoryHeading').textContent=parent?'练习记录':'我的短练习';
  document.querySelectorAll('[data-growth-label]').forEach(node=>{node.textContent=parent?'学情':'我的成长';});
  if(document.getElementById('lanConnection').dataset.state!=='download')badge('');
 }
 function emit(event,value){for(const callback of listeners.get(event)||[])callback(value);}
 const listen=(event,fn)=>{const set=listeners.get(event)||new Set();set.add(fn);listeners.set(event,set);return()=>set.delete(fn);};
 function remember(channel,value){
  if(!value||typeof value!=='object')return;
  if(Array.isArray(value)){value.forEach(item=>remember(channel,item));return;}
  if(value.id){let kind;if(value.recordType||value.images)kind=value.recordType==='answer'?'answers':'posts';else if(value.kind||value.targets)kind='learning';else if(value.questions&&value.topic)kind='training';else if(value.createdAt&&value.name&&!value.hash)kind='students';
   if(kind){const key=kind+':'+value.id,isList=channel.endsWith(':list')||channel==='learning:help-list';if(!isList||!pinned.has(key))revisions[key]=value._snapshot||(kind==='students'?JSON.stringify(value):value._revision||1);if(channel.endsWith(':get'))pinned.add(key);}
  }
  for(const key of ['post','review','students','diagnosis'])if(value[key])remember(channel,value[key]);
 }
 async function context(){
  if(loading)return loading;
  loading=(async()=>{try{const response=await fetch('/api/session',{cache:'no-store'}),data=await response.json();if(!response.ok){badge('登录已失效，请重新登录。','unauthorized');if(response.status===401)location.assign('/login');throw Object.assign(new Error(data.error),{status:response.status});}if(session&&(session.studentId!==data.studentId||session.generation!==data.generation)){badge('另一页面切换了当前学生。请保留未保存内容并刷新。','conflict');throw Object.assign(new Error('当前学生已变化，请刷新'),{status:409});}session=data;document.documentElement.dataset.lanRole=data.role;remember('students:list',data.students);renderAccount(data);return data;}catch(error){if(!error.status)badge('与服务器的连接已断开。请检查服务连接，未提交的内容尚未保存。','offline');throw error;}finally{loading=null;}})();return loading;
 }
 async function invoke(channel,...args){return rpc(channel,args);}
 async function rpc(channel,args,progress){
  if(!session)await context();const stamp=generation;pending++;
  try{const headers={'content-type':'application/json','x-csrf-token':session.csrf};
   if(progress)headers.accept='application/x-ndjson';
   const response=await fetch('/api/rpc',{method:'POST',headers,body:JSON.stringify({channel,args,expected:revisions,generation:session.generation})});
   const data=response.headers.get('content-type')?.startsWith('application/x-ndjson')?await readProgressStream(response,progress):await response.json();
   if(!response.ok||data.type==='error'){const status=data.status||response.status;if(status===401)badge('登录已失效，请重新登录。','unauthorized');else if(status===409||status===428)badge('资料已被其他设备修改。请刷新核对后再提交，当前修改未保存。','conflict');throw Object.assign(new Error(data.error),{status});}
   if(stamp!==generation)throw new Error('此当前学生已切换，旧结果已丢弃');remember(channel,data.result);changed=data.change;
   if(data.result?.download){badge('文件已生成。','download',data.result);if(data.result.inline)return data.result;const a=document.createElement('a');a.href=data.result.download;a.download=data.result.name;document.body.append(a);a.click();a.remove();return {...data.result,filePath:'浏览器下载',canceled:false};}
   return data.result;
  }catch(error){if(!error.status&&error.name==='TypeError')badge('连接已断开，本次操作未确认保存。请重新连接后检查记录。','offline');throw error;}finally{pending--;}
 }
 async function readProgressStream(response,progress){
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)throw new Error('AI 连接已中断，请重试');
    buffer+=value;
    let newline;
    while((newline=buffer.indexOf('\n'))>=0){
     const event=JSON.parse(buffer.slice(0,newline));buffer=buffer.slice(newline+1);
     if(event.type==='result'||event.type==='error')return event;
     if(event.type==='progress')progress?.(event);
    }
   }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 }
 async function chooseFile(accept){return new Promise(resolve=>{const input=document.createElement('input');input.type='file';input.accept=accept;input.style.display='none';document.body.append(input);let done=false;const finish=file=>{if(done)return;done=true;input.remove();resolve(file);};input.onchange=()=>finish(input.files[0]||null);input.addEventListener('cancel',()=>finish(null));input.click();});}

 const bridge={isWeb:true,isStudentBusy:()=>pending>0,
  getStudentContext:async()=>{const data=await context();return {studentId:data.studentId,students:data.students,role:data.role,userId:data.userId};},
  async setActiveStudent(id){if(pending)throw new Error('请等待当前操作完成');const result=await invoke('students:set-active',id);generation++;session.studentId=id;session.generation=result.generation;pinned.clear();for(const key of Object.keys(revisions))if(!key.startsWith('students:'))delete revisions[key];return result;},
  pinRecord(kind,record){if(record?.id){const key=kind+':'+record.id;pinned.add(key);revisions[key]=record._snapshot||(kind==='students'?JSON.stringify(record):record._revision||1);}},
  mediaUrl:(id,file)=>'/api/media/'+encodeURIComponent(id)+'/'+encodeURIComponent(file),
  onPostsChanged:fn=>listen('posts',fn),onAnswersChanged:fn=>listen('answers',fn),onStudentsChanged:fn=>listen('students',fn),
  async pickStudentAvatar(){const file=await chooseFile('image/*');if(!file)return null;const bitmap=await createImageBitmap(file),canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;const side=Math.min(bitmap.width,bitmap.height);canvas.getContext('2d').drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,256,256);bitmap.close();return canvas.toDataURL('image/jpeg',.85);},
  async createBackup(){return invoke('backup:create');},async restoreBackup(){
   const file=await chooseFile('.gz,application/gzip');
   if(!file)return {canceled:true};
   if(!await root.confirmAction('恢复家庭备份','恢复会替换这个家庭的试卷、作答、练习和学习记录。请确认已保留当前资料的备份。','恢复备份',{destructive:true}))return {canceled:true};
   if(!session)await context();
   pending++;
   try{
    const response=await fetch('/api/backup/restore?generation='+session.generation,{
     method:'POST',body:file,headers:{'content-type':'application/gzip','x-csrf-token':session.csrf,'x-backup-confirmed':'true'}
    });
    const result=await response.json();
    if(!response.ok)throw Object.assign(new Error(result.error),{status:response.status});
    generation++;session=null;pinned.clear();
    for(const key of Object.keys(revisions))delete revisions[key];
    emit('students',{reset:true});
    return result;
   }finally{pending--;}
  },
  async exportWorkspacePdf(title,options){return invoke('workspace:export-pdf',title,options);},
  async exportMistakePdf(title,options){return invoke('mistakes:export-pdf',title,options);},
 };
 const methods={prepareCheckedTraining:'training:prepare-checked',recheckTraining:'training:recheck',confirmManualTraining:'training:confirm-manual',confirmLearningCause:'learning:confirm-cause',knowledgeCatalog:'learning:catalog',knowledgeGraph:'learning:graph',bindKnowledge:'learning:bind',suggestKnowledge:'learning:suggest-topics',listDiagnoses:'learning:list',getDiagnosis:'learning:get',startDiagnosis:'learning:start',answerDiagnosis:'learning:answer',undoDiagnosis:'learning:undo',abandonDiagnosis:'learning:abandon',removeLearningRecord:'learning:remove',createKnowledgePractice:'learning:practice',listHelp:'learning:help-list',saveHelp:'learning:help-save',askPiHelp:'learning:coach',updateTraining:'training:update',exportTrainingPdf:'training:export-pdf',printTraining:'training:export-pdf',listStudents:'students:list',createStudent:'students:create',renameStudent:'students:rename',removeStudent:'students:remove',listPosts:'posts:list',getPost:'posts:get',createPost:'posts:create',appendPostImages:'posts:append-images',renamePost:'posts:rename',deletePost:'posts:delete',reorderPost:'posts:reorder',resetPostOrder:'posts:reset-order',setPostSubject:'posts:set-subject',removePostPage:'posts:remove-page',rotatePostPage:'posts:rotate-page',generatePostPdf:'posts:pdf',preparePostPrint:'posts:pdf',listAnswers:'answers:list',getLearningStats:'answers:learning-stats',getAnswer:'answers:get',renameAnswer:'answers:rename',createAnswer:'answers:create',importAnswerPdf:'answers:import-pdf',saveAnswerReview:'answers:save-review',exportAnswerPdf:'answers:export-pdf',requestAiAnswerReview:'answers:ai-review',reorderAnswer:'answers:reorder',resetAnswerOrder:'answers:reset-order',setAnswerSubject:'answers:set-subject',linkAnswerPost:'answers:link-post',removeAnswerPage:'answers:remove-page',deleteAnswer:'answers:delete',generateTraining:'training:generate',generateAiTraining:'training:generate-ai',listTrainings:'training:list',saveTraining:'training:save',setTrainingStatus:'training:set-status',getAiSettings:'ai:get-settings',saveAiSettings:'ai:save-settings',testAiConnection:'ai:test-connection',practiceState:'practice:state',checkPractice:'practice:check',practiceHint:'practice:hint',explainPractice:'practice:explain',getGrowth:'growth:get',setMastery:'mastery:set',draftWeeklyReport:'report:draft',confirmWeeklyReport:'report:confirm'};
 for(const [method,channel]of Object.entries(methods))bridge[method]=(...args)=>invoke(channel,...args);
 bridge.setChildPhotoAutoReview=enabled=>invoke('family:set-child-photo-review',enabled);
 bridge.setFamilyAutomation=(key,enabled)=>invoke('family:set-automation',key,enabled);
 bridge.getPhotoUploadReceipt=(method,id)=>invoke(method==='createAnswer'?'answers:upload-receipt':'posts:upload-receipt',id);
 bridge.skipPractice=input=>invoke('practice:skip',input);
 bridge.updateFeedbackQuestion=(id,input)=>invoke('answers:feedback-question',id,input);
 bridge.feedbackDetail=(id,input)=>invoke('answers:feedback-detail',id,input);
 bridge.rereadQuestion=(id,input)=>invoke('answers:reread-question',id,input);
 bridge.correctPaperQuestion=(answerId,input)=>invoke('answers:correct-question',answerId,input);
 bridge.requestAiAnswerReview=(id,progress)=>rpc('answers:ai-review',[id],progress);
 async function reviewJob(input,method){
  if(!session)await context();
  const stamp=generation,endpoint='/api/answer-review-jobs',params={...input,generation:session.generation};
  const response=method==='POST'?await fetch(endpoint,{method,headers:{'content-type':'application/json','x-csrf-token':session.csrf},body:JSON.stringify(params)}):
    await fetch(endpoint+'?'+new URLSearchParams(params),{cache:'no-store'});
  const result=await response.json();
  if(!response.ok)throw Object.assign(new Error(result.error),{status:response.status});
  if(stamp!==generation)throw new Error('当前学生已切换');
  return result;
 }
 bridge.getAnswerReviewJob=(answerId,requestId)=>reviewJob({answerId,...(requestId?{requestId}:{})},'GET');
 bridge.startAnswerReviewJob=input=>reviewJob(input,'POST');
 bridge.getAnswerReviewStatuses=async ids=>{
  if(!session)await context();
  const stamp=generation,params=new URLSearchParams({ids:ids.join(','),generation:session.generation});
  const response=await fetch('/api/answer-review-statuses?'+params,{cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Object.assign(new Error(data.error),{status:response.status});
  if(stamp!==generation)throw new Error('当前学生已切换');
  return data;
 };
 bridge.prepareCheckedTraining=(input,progress)=>rpc('training:prepare-checked',[input],progress);
 bridge.recoverTraining=(input,progress)=>rpc('training:recover-draft',[input],progress);
 bridge.recheckTraining=(id,snapshot,progress)=>rpc('training:recheck',[id,snapshot],progress);
 bridge.repairTraining=(id,snapshot,progress)=>rpc('training:recheck',[id,snapshot,true],progress);
 bridge.reviseTrainingItem=(id,snapshot,request,progress)=>rpc('training:recheck',[id,snapshot,request],progress);
 async function practiceItemJobs(input){
  if(!session)await context();
  const stamp=generation,endpoint='/api/practice-item-jobs';
  const response=input?await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf},body:JSON.stringify({...input,generation:session.generation})}):
   await fetch(endpoint+'?generation='+session.generation,{cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Object.assign(new Error(data.error),{status:response.status});
  if(stamp!==generation)throw new Error('当前学生已切换');
  return input?data.job:data.jobs;
 }
 bridge.listPracticeItemJobs=()=>practiceItemJobs();
 bridge.submitPracticeItemJob=input=>practiceItemJobs(input);
 bridge.prepareTrainingPrint=id=>invoke('training:print',id,false);
 let sharedCatalogue;
 const requestCatalogue=bridge.knowledgeCatalog;
 async function fullCatalogue(input){
  const data=await requestCatalogue(input);
  let next=data.nextOffset;
  while(Number.isInteger(next)){
   const page=await requestCatalogue({...input,offset:next});
   data.topics.push(...page.topics);
   next=page.nextOffset;
  }
  return {...data,nextOffset:null};
 }
 bridge.knowledgeCatalog=input=>{
  if(input?.limit>=1000&&input.offset===undefined){
   if(input.query||input.grade||input.semester)return fullCatalogue(input);
   sharedCatalogue ||= fullCatalogue(input).catch(error=>{sharedCatalogue=null;throw error;});
   return sharedCatalogue.then(data=>typeof structuredClone==='function'?structuredClone(data):JSON.parse(JSON.stringify(data)));
  }
  return requestCatalogue(input);
 };
 bridge.removeStudent=async id=>{const result=await invoke('students:remove',id);if(session?.studentId===id){session=null;generation++;pinned.clear();for(const key of Object.keys(revisions))delete revisions[key];}return result;};
 bridge.getAccountContext=()=>context();
 bridge.getFamilyMembers=async()=>{if(!session)await context();const response=await fetch('/api/members');const data=await response.json();if(!response.ok)throw Object.assign(new Error(data.error),{status:response.status});return data.members;};
 bridge.manageFamilyMember=async input=>{if(!session)await context();const response=await fetch('/api/members',{method:'POST',headers:{'content-type':'application/json','x-csrf-token':session.csrf},body:JSON.stringify(input)});const data=await response.json();if(!response.ok)throw Object.assign(new Error(data.error),{status:response.status});return data;};
 root.exam2pdfDesktop=bridge;
 root.sunCopyText=async text=>{try{if(navigator.clipboard){await navigator.clipboard.writeText(text);return;}}catch{}let dialog=document.getElementById('lanCopyDialog');if(!dialog){dialog=document.createElement('dialog');dialog.id='lanCopyDialog';dialog.className='knowledge-dialog';dialog.innerHTML='<h2>复制到你使用的 AI</h2><p>长按选中文字，使用系统“复制”。</p><textarea readonly rows="12" style="width:100%"></textarea><button type="button" class="btn">完成</button>';dialog.querySelector('button').onclick=()=>dialog.close();document.body.append(dialog);}dialog.querySelector('textarea').value=text;dialog.showModal();dialog.querySelector('textarea').select();};
 document.addEventListener('DOMContentLoaded',()=>{
  const logout=document.getElementById('lanLogout');
  logout.onclick=async()=>{
   logout.disabled=true;
   try{
    const response=await fetch('/api/logout',{method:'POST',headers:{'x-csrf-token':session?.csrf}});
    if(!response.ok&&response.status!==401)throw new Error('退出失败，请重试。');
    location.assign('/login');
   }catch(error){badge(error instanceof TypeError?'连接已断开，请重试。':error.message,'offline');logout.disabled=false;}
  };
 });
 setInterval(async()=>{if(!session||pending||document.hidden)return;try{const previous=changed,roster=JSON.stringify(session.students),data=await context();if(previous>=0&&data.change!==previous){changed=data.change;if(roster!==JSON.stringify(data.students))emit('students',{});emit('posts',{});emit('answers',{});root.dispatchEvent(new CustomEvent('sun-lan-refresh'));}}catch{}},3000);
})(window);
