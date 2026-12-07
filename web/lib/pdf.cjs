const path=require('node:path'),fs=require('node:fs/promises');const {fileURLToPath,pathToFileURL}=require('node:url');const {chromium}=require('playwright');
const {createPracticeHtml}=require('../core/practice-document.cjs'),{createPrintHtml,safePdfFileName}=require('../core/print-document.cjs');
const {importAnswerPdf}=require('../core/pdf-import.cjs');
const MIME={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.woff2':'font/woff2','.bcmap':'application/octet-stream','.wasm':'application/wasm'};
class PdfService{
 constructor({concurrency=process.env.WEB_PDF_CONCURRENCY ?? 2,maxQueue=9,timeoutMs=90000,queueTimeoutMs=30000}={}){
  this.browser=null;this.starting=null;this.active=0;this.waiters=[];this.jobs=new Set();this.runningTasks=new Set();this.closed=false;
  if (!/^[1-9]\d*$/.test(String(concurrency)) || !Number.isSafeInteger(Number(concurrency))) {
   throw new Error('WEB_PDF_CONCURRENCY 必须是正整数');
  }
  this.concurrency=Number(concurrency);this.maxQueue=maxQueue;this.timeoutMs=timeoutMs;this.queueTimeoutMs=queueTimeoutMs;
 }
 error(message,status){return Object.assign(new Error(message),{status});}
 async acquire(){
  if(this.closed)throw this.error('PDF 服务已关闭',503);
  if(this.active<this.concurrency){this.active++;return;}
  if(this.waiters.length>=this.maxQueue)throw this.error('PDF 任务较多，请稍后再试',429);
  await new Promise((resolve,reject)=>{
   const waiter={resolve:()=>{clearTimeout(waiter.timer);resolve();},reject:error=>{clearTimeout(waiter.timer);reject(error);}};
   waiter.timer=setTimeout(()=>{const index=this.waiters.indexOf(waiter);if(index>=0)this.waiters.splice(index,1);waiter.reject(this.error('PDF 排队超时，请稍后重试',504));},this.queueTimeoutMs);
   this.waiters.push(waiter);
  });
 }
 release(){const next=this.waiters.shift();if(next&&!this.closed)next.resolve();else{this.active--;next?.reject(this.error('PDF 服务已关闭',503));}}
 async run(task){
  await this.acquire();
  const running = Promise.resolve().then(task);
  this.runningTasks.add(running);
  try { return await running; }
  finally { this.runningTasks.delete(running); this.release(); }
 }
 async getBrowser(){if(this.browser?.isConnected())return this.browser;this.starting ||= chromium.launch({headless:true,chromiumSandbox:process.env.WEB_CHROMIUM_NO_SANDBOX!=='1',timeout:Math.min(this.timeoutMs,30000),args:process.env.WEB_CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox']:[]}).then(b=>{this.browser=b;return b;}).finally(()=>{this.starting=null;});return this.starting;}
 async page(html,task){
  await this.acquire();let context,timer,ended=false,cancel;
  const stopped=new Promise((_,reject)=>{cancel=error=>{ended=true;reject(error);void context?.close().catch(()=>{});};timer=setTimeout(()=>cancel(this.error('PDF 转换超时，请拆分或检查文件后重试',504)),this.timeoutMs);});
  this.jobs.add(cancel);
  const work=(async()=>{
   if(this.closed)throw this.error('PDF 服务已关闭',503);
   const browser=await this.getBrowser();context=await browser.newContext({serviceWorkers:'block'});
   if(ended||this.closed){await context.close();throw this.error('PDF 任务已结束',503);}
   const page=await context.newPage();
   await page.route('**/*',async route=>{
    const url=new URL(route.request().url());if(url.origin!=='http://document.local')return route.abort();
    const name=decodeURIComponent(url.pathname);if(name==='/document')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
    let base,rel;if(name.startsWith('/katex/')){base=path.dirname(require.resolve('katex/package.json'));rel='dist/'+name.slice(7);}else if(name.startsWith('/pdfjs/')){base=path.dirname(require.resolve('pdfjs-dist/package.json'));rel=name.slice(7);}else return route.abort();
    const file=path.resolve(base,rel);if(!file.startsWith(base+path.sep)||/\.\./.test(rel))return route.abort();
    try{return await route.fulfill({contentType:MIME[path.extname(file)]||'application/octet-stream',body:await fs.readFile(file)});}catch{return route.abort().catch(()=>{});}
   });
   await page.goto('http://document.local/document');await page.evaluate(()=>document.fonts.ready.then(()=>true));return task(page);
  })();
  try{return await Promise.race([work,stopped]);}
  finally{ended=true;clearTimeout(timer);this.jobs.delete(cancel);try{await context?.close();}finally{this.release();}}
 }
 async rasterizeFigure(svg){
  const clean=require('../public/shared/knowledge-render.js').safeSvg(svg);if(!clean)throw this.error('配图格式无效',422);
  return this.page('<!doctype html><meta charset="utf-8"><style>body{margin:0;background:white}svg{display:block;width:600px;height:220px}</style>'+clean,async page=>({mime:'image/png',base64:(await page.locator('svg').screenshot()).toString('base64')}));
 }
 async zoomReviewPage(image,box){
  const base64=await this.page('<!doctype html><meta charset="utf-8">',page=>page.evaluate(async ({mime,data,box})=>{
   const image=new Image();image.src='data:'+mime+';base64,'+data;await image.decode();
   const [left,top,right,bottom]=box;
   const x=Math.floor(Math.max(0,left-12)*image.width/1000),y=Math.floor(Math.max(0,top-12)*image.height/1000);
   const width=Math.ceil(Math.min(1000,right+12)*image.width/1000)-x;
   const height=Math.ceil(Math.min(1000,bottom+12)*image.height/1000)-y;
   const scale=Math.min(3,1400/Math.max(width,height));
   const canvas=document.createElement('canvas');canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);
   canvas.getContext('2d').drawImage(image,x,y,width,height,0,0,canvas.width,canvas.height);
   return canvas.toDataURL('image/png').split(',')[1];
  },{mime:image.mime,data:image.bytes.toString('base64'),box}));
  return {mime:'image/png',base64};
 }
 async render(input,stores){let html,title;if(input.kind==='training'){title=input.record.topic+(input.answers?' 答案':' 题目');html=createPracticeHtml(input.record,{answers:input.answers}).replace(/file:\/\/[^"<>]+\/node_modules\/katex\/dist\//g,'http://document.local/katex/');}
 else if(input.kind==='report'){
  const questions=[],selection=Array.isArray(input.selection)?new Set(input.selection):null;
  for(const answer of input.records)for(const [index,q]of answer.review.entries()){
   if(selection&&!selection.has(answer.id+'-'+index))continue;
   if(input.mistakesOnly&&!['部分正确','错误','未作答'].includes(q.result))continue;
   questions.push({prompt:[answer.title+' · 第 '+q.questionNo+' 题 · '+q.result,q.questionText,'学生作答：'+(q.studentAnswer||'')].filter(Boolean).join('\n'),answer:q.correctAnswer||'未填写参考答案',explanation:q.solutionSummary||''});
  }
  if(input.mistakesOnly&&!questions.length)throw this.error('没有可导出的错题',422);
  title=input.title;html=createPracticeHtml({topic:title,source:'家庭确认的批阅记录',status:'approved',questions},{answers:true}).replace(/file:\/\/[^"<>]+\/node_modules\/katex\/dist\//g,'http://document.local/katex/');
 }
 else{const record=input.record,store=input.kind==='posts'?stores.posts:stores.answers,order=input.order||record.pageOrder;if(order.length!==record.pageOrder.length||new Set(order).size!==order.length||order.some(file=>!record.pageOrder.includes(file)))throw new Error('页面顺序已变化，请重新打开');const pages=[];for(const file of order){const image=await store.resolveImage(record.id,file),meta=record.images.find(i=>i.file===file);pages.push({...meta,url:'data:'+image.mime+';base64,'+(await fs.readFile(image.path)).toString('base64')});}title=record.title;html=createPrintHtml(title,pages);}
 return this.page(html,async page=>{await page.evaluate(()=>Promise.all(Array.from(document.images,image=>image.decode())));return {bytes:await page.pdf({format:'A4',printBackground:true,preferCSSPageSize:true}),mime:'application/pdf',name:safePdfFileName(title)};});}
 async import(input){return importAnswerPdf(input,{renderPdfImpl:encoded=>this.page('<!doctype html><meta charset="utf-8"><script type="module">import * as pdfjs from "/pdfjs/build/pdf.mjs";pdfjs.GlobalWorkerOptions.workerSrc="/pdfjs/build/pdf.worker.mjs";window.pdfjs=pdfjs;</script>',async page=>{await page.waitForFunction(()=>window.pdfjs);return page.evaluate(async encoded=>{const data=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));const task=window.pdfjs.getDocument({data,isEvalSupported:false,enableXfa:false,stopAtErrors:true,cMapUrl:'/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdfjs/standard_fonts/',wasmUrl:'/pdfjs/wasm/',iccUrl:'/pdfjs/iccs/'});const doc=await task.promise;if(doc.numPages>24)throw new Error('最多24页');const pages=[];let total=0;try{for(let i=1;i<=doc.numPages;i++){const p=await doc.getPage(i),base=p.getViewport({scale:1}),scale=2200/Math.max(base.width,base.height),viewport=p.getViewport({scale}),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);await p.render({canvasContext:canvas.getContext('2d'),viewport,background:'white'}).promise;const raw=canvas.toDataURL('image/jpeg',.85),base64=raw.split(',')[1];total+=base64.length*.75;if(total>80*1024*1024)throw new Error('PDF 图片合计超过80 MB');pages.push({mime:'image/jpeg',base64,width:canvas.width,height:canvas.height});canvas.width=1;canvas.height=1;p.cleanup();}return pages;}finally{await task.destroy();}},encoded);})});}
 async close(){this.closed=true;const error=this.error('PDF 服务已关闭',503);for(const waiter of this.waiters.splice(0))waiter.reject(error);for(const cancel of this.jobs)cancel(error);try{await this.starting;}catch{}await this.browser?.close();await Promise.allSettled(this.runningTasks);}
}
let standalone;
function standaloneQueue(){return standalone ||= new PdfService();}
module.exports={PdfService,standaloneQueue};
