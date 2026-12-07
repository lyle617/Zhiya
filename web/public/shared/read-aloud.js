(function(root){
 'use strict';
 // 朗读：优先使用服务端云端朗读接口；未配置或失败时改用浏览器自带语音。
 // 不在本地部署任何语音模型。
 let statusPromise=null,audio=null,objectUrl=null,activeButton=null,epoch=0;
 const urlCache=new Map();
 function status(){
  statusPromise ||= fetch('/api/voice/status',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
  return statusPromise;
 }
 function plainText(value){
  const div=document.createElement('div');div.innerHTML=String(value??'');
  div.querySelectorAll('svg,img,script,style,.katex-mathml').forEach(node=>node.remove());
  return div.textContent.replace(/\s+/g,' ').trim();
 }
 function setActive(button){
  if(activeButton&&activeButton!==button){activeButton.setAttribute('aria-pressed','false');activeButton.classList.remove('speaking');}
  activeButton=button||null;
  if(activeButton){activeButton.setAttribute('aria-pressed','true');activeButton.classList.add('speaking');}
 }
 function stop(){
  epoch++;
  if(audio){audio.pause();audio.src='';audio=null;}
  if(root.speechSynthesis)root.speechSynthesis.cancel();
  setActive(null);
 }
 function deviceSpeak(text,token){
  return new Promise((resolve,reject)=>{
   if(!root.speechSynthesis||!root.SpeechSynthesisUtterance){reject(new Error('这台设备不支持朗读'));return;}
   const utterance=new SpeechSynthesisUtterance(text);utterance.lang='zh-CN';utterance.rate=0.9;
   const voice=root.speechSynthesis.getVoices().find(v=>/^zh(-|_)?CN/i.test(v.lang))||root.speechSynthesis.getVoices().find(v=>/^zh/i.test(v.lang));
   if(voice)utterance.voice=voice;
   utterance.onend=()=>resolve();utterance.onerror=event=>token===epoch&&event.error!=='interrupted'&&event.error!=='canceled'?reject(new Error('朗读失败')):resolve();
   root.speechSynthesis.speak(utterance);
  });
 }
 async function cloudUrl(text){
  if(urlCache.has(text))return urlCache.get(text);
  const csrf=await root.exam2pdfDesktop?.getAccountContext?.().then(s=>s.csrf).catch(()=>null);
  const response=await fetch('/api/voice/speak',{method:'POST',headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':csrf}:{})},body:JSON.stringify({text})});
  if(!response.ok)throw new Error('云端朗读暂时不可用');
  const url=URL.createObjectURL(await response.blob());
  urlCache.set(text,url);
  if(urlCache.size>60){const [first,old]=urlCache.entries().next().value;URL.revokeObjectURL(old);urlCache.delete(first);}
  return url;
 }
 async function speak(value,{button}={}){
  const text=plainText(value).slice(0,600);
  if(!text)return;
  if(button&&activeButton===button){stop();return;}
  stop();const token=epoch;setActive(button);
  try{
   const current=await status();
   if(current?.output?.provider==='cloud'){
    try{
     const url=await cloudUrl(text);if(token!==epoch)return;
     audio=new Audio(url);
     await new Promise((resolve,reject)=>{audio.onended=resolve;audio.onerror=()=>reject(new Error('播放失败'));audio.play().catch(reject);});
     return;
    }catch(error){if(token!==epoch)return;}
   }
   await deviceSpeak(text,token);
  }catch(error){if(token===epoch)root.dispatchEvent(new CustomEvent('read-aloud-error',{detail:error.message}));}
  finally{if(token===epoch)setActive(null);}
 }
 function button(label='读题'){
  return '<button class="btn ghost small-btn read-aloud" type="button" data-read-aloud aria-pressed="false" aria-label="'+label+'"><span aria-hidden="true">🔊</span> '+label+'</button>';
 }
 document.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-read-aloud]');if(!trigger)return;
  event.preventDefault();
  const source=trigger.dataset.readTarget?document.querySelector(trigger.dataset.readTarget):trigger.closest('[data-read-scope]');
  const text=trigger.dataset.readText||(source?.querySelector('[data-read-content]')||source)?.innerHTML||'';
  void speak(text,{button:trigger});
 });
 // 自动为题干加「读题」按钮：读题干与选项，不改动题目渲染（PDF 共用同一渲染）。
 function questionSpeech(stem){
  const parts=[plainText(stem.innerHTML)];
  let next=stem.nextElementSibling;
  while(next&&!next.classList.contains('knowledge-stem')){
   if(next.classList.contains('knowledge-options'))for(const option of next.children){const t=plainText(option.innerHTML);if(t)parts.push(t);}
   next=next.nextElementSibling;
  }
  return parts.filter(Boolean).join('。');
 }
 function enhance(scope){
  for(const stem of (scope.querySelectorAll?scope.querySelectorAll('.knowledge-stem:not([data-read-ready])'):[])){
   stem.dataset.readReady='true';
   const wrap=document.createElement('div');wrap.className='read-aloud-row';wrap.innerHTML=button('读题');
   wrap.firstElementChild.addEventListener('click',event=>{event.stopPropagation();void speak(questionSpeech(stem),{button:event.currentTarget});});
   stem.before(wrap);
  }
 }
 document.addEventListener('DOMContentLoaded',()=>{enhance(document);new MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1){if(node.matches?.('.knowledge-stem'))enhance(node.parentElement||document);else enhance(node);}}).observe(document.body,{childList:true,subtree:true});});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
 root.ReadAloud={speak,stop,status,button,plainText,enhance,questionSpeech};
})(window);
