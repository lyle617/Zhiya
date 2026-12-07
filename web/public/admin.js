(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 let csrf='',data=null,resetId=null,messageTimer,loading=false;
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const date=value=>new Date(value).toLocaleDateString('zh-CN');
 async function api(path,options={}){
  const response=await fetch(path,{...options,headers:{'content-type':'application/json','x-csrf-token':csrf,...options.headers}});
  const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error||'请求失败'),{status:response.status});return result;
 }
 const receiptEndpoint='/api/admin/users';
 const receiptKey=()=>data?.admin?.id?'sun.admin.receipts.'+data.admin.id:null;
 function pendingReceipts(){
  try{return JSON.parse(sessionStorage.getItem(receiptKey())||'[]');}catch{return [];}
 }
 function rememberReceipt(id,keep){
  const key=receiptKey();if(!key)return;
  try{
   const ids=new Set(pendingReceipts());if(keep)ids.add(id);else ids.delete(id);
   if(ids.size)sessionStorage.setItem(key,JSON.stringify([...ids]));else sessionStorage.removeItem(key);
  }catch{}
 }
 const readReceipt=id=>api(receiptEndpoint+'?operationId='+encodeURIComponent(id));
 async function mutate(input){
  const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const operationId=Array.from(bytes,(byte,index)=>([4,6,8,10].includes(index)?'-':'')+byte.toString(16).padStart(2,'0')).join('');
  rememberReceipt(operationId,true);
  try{
   const result=await api(receiptEndpoint,{method:'POST',body:JSON.stringify({...input,operationId})});
   rememberReceipt(operationId,false);return result;
  }catch(error){
   if(error.status&&error.status<500){rememberReceipt(operationId,false);throw error;}
   const saved=await readReceipt(operationId).catch(()=>null);
   if(saved){rememberReceipt(operationId,false);return saved.result;}
   throw new Error('操作结果还未确认，请刷新后查询。');
  }
 }
 async function reconcileReceipts(){
  const ids=pendingReceipts();if(!ids.length)return;
  const results=await Promise.all(ids.map(id=>readReceipt(id).catch(()=>null)));
  results.forEach((result,i)=>{if(result)rememberReceipt(ids[i],false);});
  const confirmed=results.filter(Boolean).length;
  message((confirmed?'已确认 '+confirmed+' 项管理操作。':'')+(confirmed<ids.length?'还有操作结果未确认。':''));
 }
 function showBookCounts(stats){$('textbookCounts').textContent='已入库 '+stats.books+' 册，共 '+stats.pages+' 页，已索引文字 '+(stats.textPages+stats.ocrPages)+' 页。';}
 const textbookInput=$('textbookFiles'), textbookChoose=$('chooseTextbookFiles'), textbookSubmit=$('importTextbookFiles'), textbookResult=$('textbookImportResult');
 let textbookOwner, textbookRows=[], importingTextbooks=false, textbookBlobStorage=true;
 const textbookBytes=new WeakMap();
 function textbookBatch(owner,mode,value){
  return new Promise((resolve,reject)=>{
   const open=indexedDB.open('sun-textbook-imports',1);
   open.onupgradeneeded=()=>open.result.createObjectStore('batches');
   open.onerror=()=>reject(open.error);
   open.onsuccess=()=>{
    const db=open.result, transaction=db.transaction('batches',mode), store=transaction.objectStore('batches');
    let request;
    try{request=mode==='readonly'?store.get(owner):store.put(value,owner);}
    catch(error){db.close();reject(error);return;}
    transaction.oncomplete=()=>{db.close();resolve(request.result);};
    transaction.onabort=()=>{db.close();reject(transaction.error);};
   };
  });
 }
 async function keepTextbookBatch(){
  const owner=textbookOwner,rows=textbookRows.slice();
  if(!owner)return;
  try{
   if(textbookBlobStorage){
    try{await textbookBatch(owner,'readwrite',rows);return;}
    catch(error){
     // Some WebKit sessions support IndexedDB but reject Blob and File values.
     if(error?.name!=='DataCloneError'&&!/Blob\/File/.test(error?.message||''))throw error;
     textbookBlobStorage=false;
    }
   }
   const portableRows=await Promise.all(rows.map(async row=>{
    if(!(row.file instanceof Blob))return row;
    if(!textbookBytes.has(row.file))textbookBytes.set(row.file,row.file.arrayBuffer());
    return {...row,file:await textbookBytes.get(row.file)};
   }));
   await textbookBatch(owner,'readwrite',portableRows);
  }catch{$('textbookSelection').title='浏览器无法保存队列，刷新后需要重新选文件。';}
 }
 function renderTextbookSelection(){
  const incomplete=textbookRows.filter(row=>row.file);
  $('textbookSelection').textContent=textbookRows.length?textbookRows.map(row=>row.name+(row.file?'':'（已导入）')).join('、'):'未选择文件';
  textbookSubmit.textContent=textbookRows.some(row=>!row.file||row.error)?'续传未完成教材':'导入教材';
  textbookSubmit.disabled=importingTextbooks||!textbookOwner||!incomplete.length;
  textbookChoose.disabled=importingTextbooks||!textbookOwner;
 }
 textbookChoose.onclick=()=>textbookInput.click();
 textbookInput.onchange=()=>{
  if(!textbookInput.files.length)return;
  textbookRows=Array.from(textbookInput.files,file=>({name:file.name,file}));textbookInput.value='';
  textbookResult.textContent='';renderTextbookSelection();void keepTextbookBatch();
 };
 $('addTextbooks').onsubmit=async event=>{
  event.preventDefault();
  if(textbookSubmit.disabled)return;
  const files=textbookRows.filter(row=>row.file);
  importingTextbooks=true;renderTextbookSelection();
  textbookResult.dataset.error='false';
  const failed=[];
  try{
   await keepTextbookBatch();
   for(const [index,row] of files.entries()){
    textbookResult.textContent='正在导入 '+(index+1)+' / '+files.length+'：'+row.name;
    try{
     const stats=await api('/api/admin/textbooks?filename='+encodeURIComponent(row.name),{method:'POST',headers:{'content-type':'application/pdf'},body:row.file});
     showBookCounts(stats);delete row.file;delete row.error;
    }catch(error){row.error=error.message;failed.push(row.name+'（'+error.message+'）');}
    await keepTextbookBatch();
   }
   textbookResult.dataset.error=String(failed.length>0);
   textbookResult.textContent='成功导入 '+(files.length-failed.length)+' 份。'+(failed.length?'导入失败：'+failed.join('、'):'');
  }finally{importingTextbooks=false;renderTextbookSelection();}
 };
 function message(text){clearTimeout(messageTimer);$('message').textContent=text;$('message').hidden=false;messageTimer=setTimeout(()=>$('message').hidden=true,4000);}
 function renderUsers(){
  const query=$('userSearch').value.trim().toLowerCase();
  const status=$('userStatus').value;
  const users=data.users.filter(u=>(status==='all'||Boolean(u.disabled)===(status==='disabled'))&&[u.name,u.username,u.tenantName].some(value=>String(value).toLowerCase().includes(query)));
  $('matchCount').textContent=users.length+' 个账号';
  $('users').innerHTML=users.map(u=>`<article class="row" data-user-id="${escape(u.id)}"><div class="identity"><strong>${escape(u.name)} · ${escape(u.username)}</strong><small>${escape(u.tenantName)} · ${u.role==='parent'?'家长':'孩子'}</small></div><span class="state ${u.disabled?'disabled':'enabled'}">${u.disabled?'已停用':'启用中'}</span><small>创建于 ${date(u.createdAt)}</small><div class="row-actions"><button class="btn" type="button" data-toggle="${escape(u.id)}" data-disabled="${u.disabled?'0':'1'}">${u.disabled?'启用':'停用'}</button><button class="btn" type="button" data-reset="${escape(u.id)}">重置密码</button></div></article>`).join('')||'<p class="empty">没有匹配的账号。</p>';
 }
 function render(){
  $('tenantCount').textContent=data.tenants.length;$('userCount').textContent=data.users.length;$('enabledCount').textContent=data.users.filter(u=>!u.disabled).length;$('adminCount').textContent=data.admins.length;
  $('adminIdentity').textContent=data.admin.name+' · '+data.admin.username+' · 全局权限';
  $('tenants').innerHTML=data.tenants.map(t=>`<article class="row tenant-row"><div class="identity"><strong>${escape(t.name)}</strong><small>创建于 ${date(t.createdAt)}</small></div><div class="tenant-counts"><span>${t.userCount} 个账号 · ${t.enabledCount} 个启用</span><small>${t.studentCount} 位学生 · ${t.paperCount} 份试卷 · ${t.answerCount} 份作答</small></div><span class="state">${t.childCount} 个孩子账号</span></article>`).join('')||'<p class="empty">暂无家庭。</p>';
  renderUsers();
  const enabled=data.admins.filter(a=>!a.disabled).length;
  $('admins').innerHTML=data.admins.map(a=>`<article class="row" data-admin-id="${escape(a.id)}"><div class="identity"><strong>${escape(a.name)} · ${escape(a.username)}</strong><small>${a.id===data.admin.id?'当前账号':'超级管理员'}</small></div><span class="state ${a.disabled?'disabled':'enabled'}">${a.disabled?'已停用':'启用中'}</span><small>创建于 ${date(a.createdAt)}</small><button class="btn" type="button" data-admin-toggle="${escape(a.id)}" data-disabled="${a.disabled?'0':'1'}" ${!a.disabled&&enabled===1?'disabled title="至少保留一位启用的管理员"':''}>${a.disabled?'启用':'停用'}</button></article>`).join('');
 }
 async function load(){
  if(loading)return;loading=true;$('refresh').disabled=true;$('overviewError').hidden=true;
  try{const [session,overview]=await Promise.all([api('/api/session'),api('/api/admin/overview')]);if(session.role!=='admin')throw new Error('此账号没有全局管理权限');csrf=session.csrf;data=overview;render();for(const id of ['changePassword','logout','newAdmin'])$(id).disabled=false;
   await reconcileReceipts();
   if(textbookOwner!==session.userId){
    textbookOwner=session.userId;textbookRows=await textbookBatch(textbookOwner,'readonly').catch(()=>null)||[];renderTextbookSelection();
    const failed=textbookRows.filter(row=>row.error);
    textbookResult.dataset.error=String(failed.length>0);
    textbookResult.textContent=failed.length?'导入失败：'+failed.map(row=>row.name+'（'+row.error+'）').join('、'):'';
   }
  }
  catch(error){if(error.status===401){location.replace('/login');return;}$('overviewError').textContent=error.message||'加载失败，请点击刷新重试';$('overviewError').hidden=false;}
  finally{loading=false;$('refresh').disabled=false;}
 }
 function openDialog(id,errorId){$(errorId).textContent='';$(id).showModal();}
 const views=[...document.querySelectorAll('[data-view]')];
 for(const button of views)button.onclick=()=>{
  for(const view of views){
   const panel=$(view.dataset.view),selected=view===button;
   panel.hidden=!selected;
   if(selected)view.setAttribute('aria-current','page');else view.removeAttribute('aria-current');
  }
  $(button.dataset.view+'Title').focus({preventScroll:true});
  if(button.dataset.view==='textbooks')api('/api/admin/textbooks').then(showBookCounts).catch(error=>{$('textbookCounts').textContent=error.message;});
 };
 $('refresh').onclick=load;
 $('userSearch').oninput=$('userStatus').onchange=()=>{if(data)renderUsers();};
 $('logout').onclick=async()=>{try{await api('/api/logout',{method:'POST'});location.assign('/login');}catch(error){message(error.message);}};
 $('newAdmin').onclick=()=>openDialog('createAdmin','formError');
 $('changePassword').onclick=()=>openDialog('adminPasswordDialog','passwordError');
 for(const button of document.querySelectorAll('[data-close]'))button.onclick=()=>$(button.dataset.close).close();
 for(const dialog of document.querySelectorAll('dialog'))dialog.addEventListener('close',()=>{for(const field of dialog.querySelectorAll('input[type=password]'))field.value='';});
 async function submit(buttonId,errorId,task){const button=$(buttonId);button.disabled=true;$(errorId).textContent='';try{await task();}catch(error){$(errorId).textContent=error.message||'操作失败，请重试';}finally{button.disabled=false;}}
 $('createForm').onsubmit=event=>{event.preventDefault();void submit('createSubmit','formError',async()=>{await mutate({action:'create-admin',username:$('newUsername').value,name:$('newName').value,password:$('newPassword').value});$('createAdmin').close();$('createForm').reset();await load();message('超级管理员已建立');});};
 $('resetForm').onsubmit=event=>{event.preventDefault();void submit('resetSubmit','resetError',async()=>{await mutate({action:'password',id:resetId,password:$('resetPasswordValue').value});$('resetPasswordDialog').close();message('密码已重置，原有登录已退出');});};
 $('passwordForm').onsubmit=event=>{event.preventDefault();void submit('passwordSubmit','passwordError',async()=>{await mutate({action:'change-password',currentPassword:$('currentAdminPassword').value,password:$('newAdminPassword').value});location.assign('/login');});};
 $('users').onclick=async event=>{
  const toggle=event.target.closest('[data-toggle]'),reset=event.target.closest('[data-reset]');
  if(reset){const user=data.users.find(u=>u.id===reset.dataset.reset);resetId=user.id;$('resetTarget').textContent=user.tenantName+' / '+user.username+'：旧登录将失效，账号启用状态保持。';openDialog('resetPasswordDialog','resetError');return;}
  if(!toggle)return;const user=data.users.find(u=>u.id===toggle.dataset.toggle),disabled=toggle.dataset.disabled==='1';
  const verb=disabled?'停用':'启用';
  if(!await window.confirmAction(verb+'家庭账号',disabled?user.username+' 的当前登录将立即失效。':user.username+' 将可以重新登录。',verb,{destructive:disabled}))return;
  toggle.disabled=true;try{await mutate({action:'disabled',id:user.id,disabled});await load();message('账号已'+(disabled?'停用':'启用'));}catch(error){message(error.message);toggle.disabled=false;}
 };
 $('admins').onclick=async event=>{
  const button=event.target.closest('[data-admin-toggle]');if(!button||button.disabled)return;
  const target=data.admins.find(a=>a.id===button.dataset.adminToggle),disabled=button.dataset.disabled==='1';
  const verb=disabled?'停用':'启用';
  if(!await window.confirmAction(verb+'超级管理员',disabled?target.username+' 的当前登录将立即失效。':target.username+' 将可以重新登录。',verb,{destructive:disabled}))return;
  button.disabled=true;try{await mutate({action:'admin-disabled',id:target.id,disabled});if(disabled&&target.id===data.admin.id){location.assign('/login');return;}await load();message('管理员状态已更新');}catch(error){message(error.message);button.disabled=false;}
 };
 void load();
})();
