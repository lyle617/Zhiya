// Explicit acceptance against an already deployed service. Creates only synthetic families.
// --manifest stores their exact IDs and credentials privately so cleanup never selects by name.
const {chromium,webkit}=require('playwright');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {sub2apiModelSettings}=require('../lib/sub2api-model.cjs');
function arg(name){const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1];}
const origin=arg('--origin'),manifestPath=arg('--manifest'),output=arg('--output');
let browser,activePage;const checks=[],errors=[],manifest={createdAt:new Date().toISOString(),origin,tenants:[]};
async function saveManifest(){await fs.writeFile(manifestPath,JSON.stringify(manifest,null,2),{mode:0o600});}
async function checkpoint(name,details={}){checks.push({name,...details});console.log(JSON.stringify({check:name,...details}));await fs.writeFile(path.join(output,'result.json'),JSON.stringify({status:'running',origin,checks,errors},null,2));}
async function ready(page){await page.waitForFunction(()=>window.__exam2pdfBootComplete&&state.studentReady&&!desktop.isStudentBusy(),null,{timeout:60000});await page.evaluate(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()));}
async function login(page,username,password){await page.goto(origin+'/login');await page.locator('#username').fill(username);await page.locator('#password').fill(password);await page.locator('#submitButton').click();await ready(page);}
async function signup(page,suffix){
 const username='deploy.'+randomUUID().slice(0,8)+'.'+suffix,password=randomUUID()+'A!';
 await page.goto(origin);await page.locator('#registerTab').click();await page.locator('#familyName').fill('部署验收合成家庭 '+suffix);await page.locator('#displayName').fill('合成验收家长');await page.locator('#username').fill(username);await page.locator('#password').fill(password);await page.locator('#submitButton').click();await ready(page);
 const session=await page.evaluate(()=>desktop.getAccountContext());const entry={tenantId:session.tenantId,userId:session.userId,studentId:session.studentId,username,password};manifest.tenants.push(entry);await saveManifest();return entry;
}
async function taskState(page,id,timeout=400000){
 const progress=page.locator('#'+id+':is([data-state="success"],[data-state="error"])');
 await progress.waitFor({state:'attached',timeout});
 assert.equal(await progress.getAttribute('data-state'),'success',await progress.innerText());
}
async function download(page,action,name){const pending=page.waitForEvent('download',{timeout:120000});await action();const file=await pending;await file.saveAs(path.join(output,name));const bytes=await fs.readFile(path.join(output,name));assert.equal(bytes.subarray(0,4).toString(),'%PDF');return bytes;}
async function approve(page){
 await page.locator('#trainingAnswerDetails').evaluate(d=>{d.open=true;d.dispatchEvent(new Event('toggle'));});
 for(const field of await page.locator('[data-manual-item]').all()){
  const summary=field.locator('xpath=..').locator('summary');
  if(!await field.isVisible())await summary.click();
  await field.locator('input[type=checkbox]').check();
  await field.locator('textarea').fill('逐题核对合成题的条件、图形、独立计算与参考答案');
 }
 await page.locator('#approveTrainingButton').click();await page.waitForFunction(()=>state.training.status==='approved');
}
async function review(page){
 await page.locator('#aiReviewButton').click();
 await page.locator('#confirmDialog[open] #confirmOk').click();
 await taskState(page,'piReviewProgress');
 await page.locator('#aiReviewButton:enabled').waitFor();
 const draft=await page.evaluate(()=>state.reviewDraft);
 assert.ok(draft.length,'Pi completed without a review draft');
 return draft;
}
async function archiveReview(page){
 const saved=page.waitForResponse(response=>{
  const request=response.request();
  return new URL(response.url()).pathname==='/api/rpc'&&request.method()==='POST'&&request.postDataJSON().channel==='answers:save-review';
 },{timeout:20000});
 await page.locator('[data-action=archive-review]').click();
 const response=await saved;
 assert.ok(response.ok(),'Archive review failed: '+(response.ok()?'':(await response.json()).error));
 await page.waitForFunction(()=>state.currentAnswer.reviewStatus==='confirmed');
}
async function main(){
 assert.ok(origin&&manifestPath&&output,'必须明确提供 --origin、--manifest 和 --output');assert.equal(new URL(origin).origin,origin);
 const resume=process.argv.includes('--resume');
 await fs.mkdir(output,{recursive:true});await fs.mkdir(path.dirname(manifestPath),{recursive:true,mode:0o700});
 if(resume){Object.assign(manifest,JSON.parse(await fs.readFile(manifestPath,'utf8')));assert.equal(manifest.origin,origin);assert.notEqual(manifest.cleanedUp,true,'验收家庭已清理，不能继续原会话');const previous=JSON.parse(await fs.readFile(path.join(output,'result.json'),'utf8'));checks.push(...previous.checks);}else await fs.writeFile(manifestPath,JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
 const expectedAi=sub2apiModelSettings(arg('--model'),process.env.SUB2API_MODEL);
 const health=await(await fetch(origin+'/health')).json();assert.equal(health.version,'0.4.0');assert.equal(health.ai.model,expectedAi.model);assert.equal(health.ai.reasoningEffort,expectedAi.reasoningEffort);assert.equal(health.ai.managed,true);
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1024,height:1366},hasTouch:true,isMobile:true,acceptDownloads:true});const a=await context.newPage();activePage=a;a.setDefaultTimeout(60000);a.on('pageerror',e=>errors.push(e.message));
 let first,paper,file;
 if(!resume){
 assert.equal((await a.request.get(origin+'/app',{maxRedirects:0})).status(),302);assert.equal((await a.request.get(origin+'/api/pair')).status(),404);first=await signup(a,'alpha');
 assert.equal((await a.request.get(origin+'/api/admin/overview')).status(),403);await checkpoint('deployed version, login, family registration and parent/admin boundary',{version:health.version,model:health.ai.model});
 await a.locator('.nav-item[data-screen=s5]').click();
 for(const topic of ['cnm_p001','cnm_p002','cnm_p003'])await a.locator('[data-topic='+topic+']').click();
 await a.waitForFunction(()=>[...document.querySelectorAll('#knowledgeGraph canvas')].some(canvas=>
  canvas.width&&canvas.height&&canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((value,index)=>index%4===3&&value>0)
 ),null,{timeout:10000});
 assert.match(await a.locator('#knowledgeGraphText').textContent(),/硬先修/);
 await a.locator('#knowledgeGraph').screenshot({path:path.join(output,'knowledge-graph.png')});
 await a.locator('.nav-item[data-screen=s5]').click();
 await a.locator('[data-mistake-view=questions]').click();
 await a.locator('#mistakeFilter').click();await a.waitForFunction(()=>document.querySelector('#mistakeFilter').matches(':open'));
 await a.locator('#mistakeFilter option[value=active]').click();assert.equal(await a.locator('#mistakeFilter').inputValue(),'active');
 await a.locator('#mistakeFilter').selectOption('all');
 await a.locator('.nav-item[data-screen=s6]').click();
 assert.equal(await a.locator('#practiceIncludeZero').isVisible(),false);
 await a.locator('#practiceDetails summary').click();assert.equal(await a.locator('#practiceIncludeZero').isVisible(),true);
 await a.locator('#practiceDetails summary').click();
 await checkpoint('sidebar knowledge graph renders visibly, mistake picker selects, and practice settings expand');
 await a.locator('.nav-item[data-screen=sSettings]').click();await a.locator('#piCheckConnection').click();await taskState(a,'piConnectionProgress');assert.equal(await a.locator('#aiVisionMetric').innerText(),'支持图片');await checkpoint('real Pi text and image capability');
 const png=await a.evaluate(()=>{const c=document.createElement('canvas');c.width=800;c.height=500;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,800,500);x.fillStyle='black';x.font='32px sans-serif';x.fillText('Synthetic math worksheet',40,65);x.fillText('1. Calculate: 1 + 1 = ?',40,150);x.fillText('Student answer: 3',40,210);x.fillText('2. Calculate: 2 + 3 = ?',40,320);x.fillText('Student answer: 5',40,380);return c.toDataURL('image/png').split(',')[1];});
 file={name:'synthetic-math.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')};
 await a.locator('#postFiles').setInputFiles(file);await a.waitForFunction(()=>state.posts.length===1);paper=await a.evaluate(()=>state.posts[0]);
 await a.locator('#s0c [data-screen=s0b]').click();assert.equal(await a.locator('#postList .post-card').count(),1);await a.locator('#postList [data-action=open-post]').click();
 await a.locator('#s0c .export-menu > summary').click();
 const pdf=await download(a,()=>a.locator('[data-action=post-pdf]').click(),'paper.pdf');await checkpoint('image import, immediate paper library visibility and real PDF export');
 await a.locator('.nav-item[data-screen=s1b]').click();await a.locator('#gradeFiles').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:pdf});await a.waitForFunction(()=>state.gradePages.length===1);await a.locator('#gradeTitle').fill('合成两题 · 部署验收');await a.locator('#gradeAutoReview').uncheck();await a.locator('[data-action=save-answer]').click();await a.waitForFunction(()=>state.currentAnswerId&&document.getElementById('s3').classList.contains('active'));
 const draft=await review(a);assert.equal(draft.length,2);assert.equal(draft[0].result,'错误');assert.equal(draft[1].result,'正确');assert.ok(draft[0].topicRefs.length);await a.screenshot({path:path.join(output,'live-review.png'),fullPage:true});await archiveReview(a);const answer=await a.evaluate(()=>state.currentAnswer);
 await checkpoint('real image/PDF grading, exact synthetic gold answers, automatic standard links and parent confirmation',{questions:draft.map(q=>({questionNo:q.questionNo,result:q.result,topicIds:q.topicRefs.map(r=>r.topicId)}))});
 await a.evaluate(async id=>{const r=await desktop.getAnswer(id);await desktop.bindKnowledge({answerId:id,questionNo:r.review[0].questionNo,expectedRevision:r.reviewRevision,topicIds:[]});await loadAnswers();},answer.id);
 await a.locator('.nav-item[data-screen=s5]').click();await a.locator('[data-mistake-view=questions]').click();await a.locator('#mistakeList [data-knowledge-bind]').first().click();await taskState(a,'knowledgeMappingProgress');const mapped=await a.evaluate(id=>desktop.getAnswer(id),answer.id);assert.ok(mapped.review[0].topicRefs.length);await a.locator('#knowledgeBindCancel').click();await checkpoint('real Pi backfills and persists existing mistake topic links');
 await a.locator('#mistakeList [data-knowledge-cause]').first().click();await a.locator('#practiceCauseNote').fill('将两个一合并时多算了一个，需逐个对应核对');await a.locator('#practiceCauseReadable').check();await a.locator('#practiceCauseReference').check();await a.locator('#practiceCauseForm [type=submit]').click();await a.waitForFunction(()=>document.getElementById('practiceCauseSummary').textContent.includes('已选第'));
 await a.locator('#practiceDetails').evaluate(details=>{details.open=true;});await a.locator('#practiceCount').selectOption('3');await a.locator('#practiceSource').selectOption('ai');await a.locator('#generateTrainingButton').click();await taskState(a,'piPracticeProgress');const targeted=await a.evaluate(()=>state.training);assert.equal(targeted.context.evidenceKind,'confirmed_cause');assert.equal(targeted.context.causes.length,1);assert.equal(targeted.actualCount,3);assert.notEqual(targeted.quality.state,'blocked');await checkpoint('confirmed cause enters real targeted generation and independent checks',{topicId:targeted.context.topic.id,state:targeted.quality.state,count:targeted.actualCount});
 await a.evaluate(()=>{switchScreen('s5');setMistakeView('topics');});await a.evaluate(()=>KnowledgeWorkspace.open({topicIds:['cnm_p001']}));await a.locator('#knowledgeStart').click();await a.locator('[data-knowledge-action=answer]').waitFor();let diagnosis=(await a.evaluate(()=>desktop.listDiagnoses()))[0];
 for(let i=0;i<8;i++){diagnosis=await a.evaluate(id=>desktop.getDiagnosis(id),diagnosis.id);if(diagnosis.finished)break;await a.locator('[data-knowledge-action=skip]').click();await a.locator('[data-knowledge-action=next]').click();}
 assert.equal((await a.evaluate(id=>desktop.getDiagnosis(id),diagnosis.id)).finished,true);await checkpoint('real standard catalogue, graph and full diagnosis session');
 await a.locator('.nav-item[data-screen=s6]').click();await a.locator('#trainingTopic').selectOption('cnm_p001');await a.locator('#practiceDetails').evaluate(details=>{details.open=true;});await a.locator('#practiceCount').selectOption('5');await a.locator('#practiceSource').selectOption('ai');await a.locator('#generateTrainingButton').click();await taskState(a,'piPracticeProgress');const countPractice=await a.evaluate(()=>state.training);assert.equal(countPractice.questions.length,5);assert.equal(countPractice.quality.state,'passed');
 await a.locator('#s7.active').waitFor();
 }else{
 first=manifest.tenants[0];assert.ok(first);await login(a,first.username,first.password);paper=(await a.evaluate(()=>desktop.listPosts()))[0];assert.ok(paper);
 const image=await a.request.get(origin+'/api/media/'+paper.id+'/'+paper.pageOrder[0]);assert.equal(image.status(),200);file={name:paper.pageOrder[0],mimeType:image.headers()['content-type'].split(';')[0],buffer:await image.body()};
 await a.evaluate(async()=>{const r=(await desktop.listTrainings()).find(r=>r.context?.topic.id==='cnm_p001'&&r.questions.length===5);if(!r)throw new Error('无可恢复的合成五题草稿');renderTrainingRecord(r);switchScreen('s7');});
 }
 if(!checks.some(c=>c.name.startsWith('five real visual questions'))){
 assert.equal(await a.locator('#approveTrainingButton').isDisabled(),true);
 const visualIndex=await a.evaluate(()=>state.training.questions.findIndex(q=>q.figure));assert.ok(visualIndex>=0,'本次图片求助需要一题实际带图题');
 await a.locator('#trainingDetailQuestions [data-knowledge-training-help="'+visualIndex+'"]').click();await a.locator('#knowledgeHelp[open] .knowledge-figure svg').waitFor();await a.locator('#knowledgeHelp-problem').fill('看图数数时担心重复或漏掉');await a.locator('#knowledgeHelp-prompt').fill('请给一个提示与核验办法，不直接告诉我答案');await a.locator('#knowledgeAskPi').click();await a.locator('#confirmDialog[open] #confirmOk').click();await taskState(a,'knowledgePiProgress');assert.ok((await a.locator('#knowledgeHelp-advice').inputValue()).length>10);await a.locator('#knowledgeHelp-verification').fill('从另一端逐个再数一遍');await a.locator('#knowledgeHelp-explanation').fill('每个对象数一次并比较两次数量');await a.locator('#knowledgeSaveHelp').click();await a.waitForFunction(()=>document.getElementById('knowledgeHelpStatus').textContent.includes('已保存'));await a.screenshot({path:path.join(output,'live-visual-help.png'),fullPage:true});await a.locator('#knowledgeCloseHelp').click();await approve(a);await a.locator('#practiceDownloadActions > summary').click();await download(a,()=>a.locator('#knowledgeExportQuestions').click(),'practice.pdf');await a.locator('#practiceDownloadActions > summary').click();await download(a,()=>a.locator('#knowledgeExportAnswers').click(),'answers.pdf');await checkpoint('five real visual questions, program checks, blind solve, Pi picture help, saved verification, approval and two PDFs',{count:5,quality:await a.evaluate(()=>state.training.quality.state)});
 }
 const training=await a.evaluate(()=>state.training);
 if(!manifest.child){
 const existing=(await a.evaluate(()=>desktop.getFamilyMembers())).find(m=>m.role==='child');
 const childUsername=existing?.username||'deploy.'+randomUUID().slice(0,8)+'.child',childPassword=randomUUID()+'A!';
 if(existing){await a.evaluate(input=>desktop.manageFamilyMember(input),{action:'password',id:existing.id,password:childPassword});}
 else{await a.locator('.nav-item[data-screen=sSettings]').click();await a.locator('#openWebAccounts').click();await a.locator('#webMemberName').fill('合成验收孩子');await a.locator('#webMemberUsername').fill(childUsername);await a.locator('#webMemberPassword').fill(childPassword);await a.locator('#webMemberForm button[type=submit]').click();await a.waitForFunction(()=>document.getElementById('webAccountMessage').textContent.includes('已建立'));await a.locator('#closeWebAccounts').click();}
 manifest.child={username:childUsername,password:childPassword};await saveManifest();
 }
 const childContext=await browser.newContext({viewport:{width:820,height:1180},hasTouch:true,isMobile:true,acceptDownloads:true}),child=await childContext.newPage();child.setDefaultTimeout(60000);child.on('pageerror',e=>errors.push(e.message));await login(child,manifest.child.username,manifest.child.password);
 const childRows=await child.evaluate(()=>desktop.listTrainings());assert.equal(childRows.length,1);assert.ok(childRows.every(r=>r.questions.every(q=>q.answer==='请完成后与家长核对')));assert.doesNotMatch(JSON.stringify(childRows),/mathSpec|proposedAnswer|qualitySignature/);assert.equal(await child.evaluate(async id=>{try{await desktop.exportTrainingPdf(id,true);return 200;}catch(e){return e.status;}},training.id),403);
 await child.locator('.nav-item[data-screen=s6]').click();await child.locator('#trainingHistory .post-open[data-id="'+training.id+'"]').click();assert.equal(await child.locator('#trainingAnswerDetails').isVisible(),false);await child.locator('#practiceDownloadActions > summary').click();await download(child,()=>child.locator('#knowledgeExportQuestions').click(),'child-practice.pdf');
 if(!checks.some(c=>c.name.startsWith('child login, answer redaction'))){
 const submissionTitle='合成孩子作答 '+randomUUID().slice(0,8);
 await child.locator('.nav-item[data-screen=sHome]').click();await child.locator('#homeUpload').click();await child.locator('#gradeFiles').setInputFiles({...file,name:'child-answer.png'});await child.waitForFunction(()=>state.gradePages.length===1);await child.locator('#gradeTitle').fill(submissionTitle);await child.locator('[data-action=save-answer]').click();await child.waitForFunction(title=>state.currentAnswer?.title===title,submissionTitle);const childAnswerId=await child.evaluate(()=>state.currentAnswerId);assert.equal(await child.locator('#aiReviewButton').isVisible(),false);
 await a.locator('.nav-item[data-screen=s1b]').click();await a.waitForFunction(id=>state.answers.some(r=>r.id===id),childAnswerId);await a.locator('#answerList [data-action=open-answer-review][data-id="'+childAnswerId+'"]').click();await a.locator('#answerTraining').selectOption(training.id);await review(a);await archiveReview(a);await a.waitForFunction(id=>state.trainingHistory.find(t=>t.id===id)?.progress.complete,training.id);await a.locator('#s4 .export-menu > summary').click();await download(a,()=>a.locator('#s4 [data-action=export-report]').first().click(),'child-review.pdf');await checkpoint('child login, answer redaction, question PDF, photo submission, parent real grading and linked completion');
 }
 const bContext=await browser.newContext(),b=await bContext.newPage();if(manifest.tenants[1])await login(b,manifest.tenants[1].username,manifest.tenants[1].password);else await signup(b,'beta');assert.deepEqual(await b.evaluate(()=>desktop.listPosts()),[]);assert.notEqual((await b.request.get(origin+'/api/media/'+paper.id+'/'+paper.pageOrder[0])).status(),200);const answerId=await a.evaluate(async()=>(await desktop.listAnswers())[0].id);assert.equal(await b.evaluate(async id=>{try{await desktop.getAnswer(id);return true;}catch{return false;}},answerId),false);const exported=await a.evaluate(id=>desktop.exportTrainingPdf(id,false),training.id);assert.equal((await b.request.get(origin+exported.download)).status(),404);await checkpoint('two deployed families cannot share records, photos or generated downloads');
 const sibling=await a.evaluate(()=>desktop.createStudent('合成第二位学生'));await a.evaluate(id=>desktop.setActiveStudent(id),sibling.id);await a.reload();await ready(a);assert.deepEqual(await a.evaluate(()=>desktop.listPosts()),[]);assert.equal(await child.evaluate(async id=>{try{await desktop.setActiveStudent(id);return 200;}catch(e){return e.status;}},sibling.id),403);await a.evaluate(id=>desktop.setActiveStudent(id),first.studentId);await a.reload();await ready(a);await checkpoint('multi-student isolation and child cannot switch students');
 const otherContext=await browser.newContext(),other=await otherContext.newPage();await login(other,first.username,first.password);await a.evaluate(id=>desktop.getPost(id),paper.id);await other.evaluate(id=>desktop.getPost(id),paper.id);await a.evaluate(id=>desktop.renamePost(id,'合成试卷更新'),paper.id);assert.equal(await other.evaluate(async id=>{try{await desktop.renamePost(id,'过期修改');return 200;}catch(e){return e.status;}},paper.id),409);
 await otherContext.setOffline(true);assert.equal(await other.evaluate(async()=>{try{await desktop.listPosts();return true;}catch{return false;}}),false);await otherContext.setOffline(false);await other.reload();await ready(other);assert.equal((await other.evaluate(()=>desktop.listPosts()))[0].title,'合成试卷更新');await otherContext.close();await checkpoint('stale editor conflict and offline reconnect preserve data');
 const backupWait=a.waitForEvent('download');await a.evaluate(()=>desktop.createBackup());const backup=await backupWait;await backup.saveAs(path.join(output,'synthetic-backup.tar.gz'));await a.evaluate(()=>desktop.startDiagnosis({topicIds:['cnm_p003']}));const chooser=a.waitForEvent('filechooser');const restoring=a.evaluate(()=>desktop.restoreBackup());await(await chooser).setFiles(path.join(output,'synthetic-backup.tar.gz'));await a.locator('#confirmDialog[open] #confirmOk').click();await restoring;await a.reload();await ready(a);assert.equal((await a.evaluate(()=>desktop.listDiagnoses())).length,1);assert.equal((await a.evaluate(()=>desktop.listTrainings())).find(r=>r.id===training.id).status,'approved');assert.deepEqual(await b.evaluate(()=>desktop.listPosts()),[]);await checkpoint('deployed family backup and restore retain signed publication and isolate other families');
 const wk=await webkit.launch({headless:true});try{const w=await wk.newPage({viewport:{width:820,height:1180},hasTouch:true,isMobile:true});await login(w,first.username,first.password);assert.equal((await w.evaluate(()=>desktop.listPosts())).length,1);await w.emulateMedia({colorScheme:'dark'});await w.evaluate(()=>switchScreen('s6'));assert.match(await w.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),/^light(?: only)?$/);await w.setViewportSize({width:390,height:844});assert.equal(await w.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await w.screenshot({path:path.join(output,'webkit-mobile.png'),fullPage:true});await w.locator('#lanLogout').click();await w.waitForURL('**/login');}finally{await wk.close();}await checkpoint('deployed WebKit/iPad viewport login, persisted data, light-only theme and narrow layout');
 const session=await a.evaluate(()=>desktop.getAccountContext());manifest.resume={tenantId:first.tenantId,username:first.username,password:first.password,paperId:paper.id,trainingId:training.id,studentId:first.studentId};await saveManifest();
 const response=await a.request.get(origin+'/public/workspace.js'),etag=response.headers().etag;assert.ok(etag);assert.equal((await a.request.get(origin+'/public/workspace.js',{headers:{'if-none-match':etag}})).status(),304);assert.equal((await a.request.get(origin+'/api/session')).headers()['cache-control'],'no-store');assert.equal(session.tenantId,first.tenantId);await a.screenshot({path:path.join(output,'deployed-workspace.png'),fullPage:true});
 await child.locator('#lanLogout').click();await child.waitForURL('**/login');await a.locator('#lanLogout').click();await a.waitForURL('**/login');assert.equal((await a.request.get(origin+'/api/session')).status(),401);await b.locator('#lanLogout').click();await b.waitForURL('**/login');assert.deepEqual(errors,[]);await checkpoint('authenticated static cache, private no-store and logout revocation');
 await fs.writeFile(path.join(output,'result.json'),JSON.stringify({status:'passed',date:new Date().toISOString(),origin,version:health.version,model:health.ai.model,data:'synthetic families only on deployed service',checks,errors},null,2));console.log(JSON.stringify({status:'passed',groups:checks.length,output}));
}
main().catch(async error=>{console.error(error.stack);if(activePage)await activePage.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});if(output)await fs.writeFile(path.join(output,'result.json'),JSON.stringify({status:'failed',origin,checks,errors,error:error.message},null,2));process.exitCode=1;}).finally(async()=>{await browser?.close();});
