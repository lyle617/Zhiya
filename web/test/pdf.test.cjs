const test=require('node:test'),assert=require('node:assert/strict');const {PdfService}=require('../lib/pdf.cjs');
function blockedBrowser(service){const contexts=[];service.getBrowser=async()=>({newContext:async()=>{let reject;const context={route:async()=>{},newPage:async()=>({route:async()=>{},goto:async()=>{},evaluate:()=>new Promise((_,r)=>reject=r)}),close:async()=>{context.closed=true;reject?.(new Error('context closed'));}};contexts.push(context);return context;}});return contexts;}
test('PDF jobs time out, close their context and release capacity',async()=>{const service=new PdfService({concurrency:1,timeoutMs:40});const contexts=blockedBrowser(service);try{await assert.rejects(service.page('',async()=>{}),{status:504});assert.equal(contexts[0].closed,true);assert.equal(service.active,0);}finally{await service.close();}});
test('PDF queue is bounded and closing rejects active and queued jobs',async()=>{const service=new PdfService({concurrency:1,maxQueue:1,timeoutMs:5000});blockedBrowser(service);const active=service.page('',async()=>{});const activeCheck=assert.rejects(active,/关闭/);await new Promise(r=>setImmediate(r));const queued=service.page('',async()=>{}),queuedCheck=assert.rejects(queued,/关闭/);await assert.rejects(service.page('',async()=>{}),{status:429});await service.close();await Promise.all([activeCheck,queuedCheck]);assert.equal(service.waiters.length,0);assert.equal(service.active,0);});
test('standalone Chromium exports a formula practice and PDF.js imports it without Electron',async t=>{const service=new PdfService();t.after(()=>service.close());const record={topic:'纯Web测试',source:'自制',status:'approved',questions:[{prompt:'计算 $\\frac12+\\frac13$',answer:'$\\frac56$',explanation:'通分为六分之三加六分之二。'}]};const output=await service.render({kind:'training',record,answers:false});assert.equal(output.bytes.subarray(0,5).toString(),'%PDF-');const converted=await service.import({base64:output.bytes.toString('base64'),name:'practice.pdf'});assert.equal(converted.pages.length,1);assert.equal(converted.pages[0].mime,'image/jpeg');assert.ok(converted.pages[0].base64.length>1000);});

test('rasterizes safe math SVG for actual Pi vision and rejects active content',async t=>{
 const {PdfService}=require('../lib/pdf.cjs'),pdf=new PdfService();t.after(()=>pdf.close());
 const result=await pdf.rasterizeFigure('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><circle cx="25" cy="25" r="15" fill="blue"/></svg>');
 assert.equal(result.mime,'image/png');assert.equal(Buffer.from(result.base64,'base64').subarray(1,4).toString(),'PNG');
 await assert.rejects(pdf.rasterizeFigure('<svg><script>alert(1)</script></svg>'),/配图/);
});

test('ordinal practice is solved from the real PNG and exports in monochrome',async t=>{
 const {startPiFixture}=require('../scripts/pi-fixture.cjs');
 const {buildPracticeContext}=require('../core/practice-context.cjs');
 const {prepareCheckedPractice}=require('../core/ai-practice-service.cjs');
 const {renderPracticeCandidate}=require('../core/practice-checks.cjs');
 const {completeWithPi}=require('../core/pi-runtime.cjs');
 const {createPracticeHtml}=require('../core/practice-document.cjs');
 const taxonomy=require('../core/taxonomy.cjs');
 const gateway=await startPiFixture(),pdf=new PdfService();
 t.after(()=>Promise.all([gateway.close(),pdf.close()]));
 const context=await buildPracticeContext({topicId:'cnm_p003',count:3},{taxonomy,studentId:'ordinal-png-test'});
 const objects=['stone','flag','pen','card','book'];
 const questions=[3,0,4].map(index=>renderPracticeCandidate({criterionIndexes:[1],answer:String(index+1),
  mathSpec:{kind:'ordinal',objects,target:objects[index],direction:'left'}},context));
 const draft=await prepareCheckedPractice({context,questions},{rasterizeFigure:figure=>pdf.rasterizeFigure(figure),
  complete:input=>completeWithPi({...input,baseUrl:gateway.baseUrl,apiKey:'pi-fixture-key',model:'gpt-6.1-sol',allowInsecureHttp:true})});
 assert.equal(draft.quality.state,'passed');
 assert.ok(gateway.requests.some(request=>request.kind==='independent'&&request.images));
 const record={...draft,status:'approved'};
 const print=await pdf.page(createPracticeHtml(record),async page=>{
  await page.emulateMedia({media:'print'});
  return page.locator('.knowledge-figure svg').first().locator('circle').evaluateAll(circles=>circles.map(circle=>
   [getComputedStyle(circle).fill,getComputedStyle(circle).stroke]));
 });
 assert.deepEqual(print.map(([fill])=>fill),['rgb(255, 255, 255)','rgb(255, 255, 255)','rgb(255, 255, 255)','rgb(0, 0, 0)','rgb(255, 255, 255)']);
 assert.ok(print.every(([,stroke])=>stroke==='rgb(0, 0, 0)'));
 const output=await pdf.render({kind:'training',record,answers:false});
 const converted=await pdf.import({base64:output.bytes.toString('base64'),name:'ordinal.pdf'});
 assert.equal(converted.pages.length,1);
});

test('a five-question visual practice does not add a page containing only the source footer',async t=>{
 const pdf=new PdfService();t.after(()=>pdf.close());const {renderSpec}=require('../core/practice-checks.cjs');
 const specs=[{kind:'count',objects:['a','b']},{kind:'count',objects:['a','b','c','d','e']},{kind:'neighbor',value:1,direction:'after'},{kind:'neighbor',value:4,direction:'before'},{kind:'neighbor',value:4,direction:'after'}];
 const record={topic:'1到5各数的认识',source:'Pi 生成草稿',status:'approved',questions:specs.map(s=>({...renderSpec(s),topicName:'1到5各数的认识',topicGrade:1,topicSemester:'上'}))};
 for(const answers of [false,true]){const result=await pdf.render({kind:'training',record,answers});const converted=await pdf.import({base64:result.bytes.toString('base64'),name:'visual-practice.pdf'});assert.equal(converted.pages.length,1,answers?'答案卷不应有仅含页脚的第二页':'题目卷不应有仅含页脚的第二页');}
});

test('the online PDF limit defaults to two and shares its slots with non-browser tasks',async t=>{
 const previous=process.env.WEB_PDF_CONCURRENCY;
 t.after(()=>{if(previous===undefined)delete process.env.WEB_PDF_CONCURRENCY;else process.env.WEB_PDF_CONCURRENCY=previous;});
 delete process.env.WEB_PDF_CONCURRENCY;
 assert.equal(new PdfService().concurrency,2);
 process.env.WEB_PDF_CONCURRENCY='0';
 assert.throws(()=>new PdfService(),/正整数/);
 process.env.WEB_PDF_CONCURRENCY='1';
 const service=new PdfService();
 const contexts=blockedBrowser(service);
 let finish;
 const hold=service.run(()=>new Promise(resolve=>{finish=resolve;}));
 await new Promise(resolve=>setImmediate(resolve));
 const page=service.page('',async()=>null);
 const closed=assert.rejects(page,/关闭/);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(contexts.length,0);
 assert.equal(service.waiters.length,1);
 finish();
 await hold;
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(contexts.length,1);
 await service.close();
 await closed;
});

test('a locally prepared family paper is tied to its source images and print layout',async t=>{
 const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'sun-fixed-paper-'));
 t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
 const {preparePaper,readPreparedPaper}=require('../lib/prepared-papers.cjs');
 const file=path.join(tmp,'page.png');
 await fs.writeFile(file,'synthetic image content');
 const store={async resolveImage(){return {path:file,mime:'image/png'};}};
 const pdf={async render(){return {bytes:Buffer.from('%PDF-fixture')};}};
 const record={id:require('node:crypto').randomUUID(),title:'原卷',studentId:'a',pageOrder:['page.png'],images:[{file:'page.png',width:100,height:120,rotation:0}]};
 await preparePaper(tmp,store,record,pdf);
 assert.equal((await readPreparedPaper(tmp,store,record)).bytes.toString(),'%PDF-fixture');
 assert.equal(await readPreparedPaper(tmp,store,{...record,title:'改名'}),null);
 assert.equal(await readPreparedPaper(tmp,store,{...record,studentId:'b'}),null);
 assert.equal(await readPreparedPaper(tmp,store,record,[]),null);
 record.images[0].rotation=90;
 assert.equal(await readPreparedPaper(tmp,store,record),null);
 record.images[0].rotation=0;
 await fs.writeFile(file,'replacement content');
 assert.equal(await readPreparedPaper(tmp,store,record),null);
});
