const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');
async function switchStudent(page,id){
 await page.waitForFunction(()=>!desktop.isStudentBusy()&&!studentFocus.pending&&!studentFocus.changing);
 await page.locator('#currentStudentLabel').click();await page.locator('#studentSwitchList [data-id="'+id+'"]').click();
 await page.waitForFunction(id=>state.activeStudentId===id&&state.studentReady&&!studentFocus.changing,id);
}
async function extendedFlows({parent,child,browser,server,training,paper,file,first,output,checks,errors}){
 const a=parent;
 // Exercise the child's actual upload UI, then the parent's grading and completion path.
 await child.locator('#sHome.active').waitFor();
 assert.equal(await child.locator('[data-screen=sSettings]').isVisible(),false);
 assert.equal(await child.locator('#currentStudentLabel').isVisible(),false);
 await child.locator('#homeChildPractice').waitFor();
 await child.locator('#homeChildPractice').click();
 // Online questions are checked by the server; hints are tiered and the child explains afterwards.
 const coachState=await child.evaluate(id=>desktop.practiceState({trainingId:id}),training.id);
 assert.doesNotMatch(JSON.stringify(coachState),/"answer"/);
 const coachIndex=coachState.items.findIndex(item=>item.format);assert.ok(coachIndex>=0,'practice has an online question');
 const coachItem=coachState.items[coachIndex],coachQuestion=training.questions[coachIndex];
 const coachPanel=child.locator('#s7.active .coach-panel[data-coach-index="'+coachIndex+'"]');
 await coachPanel.locator('form[data-coach-form]').waitFor();
 assert.equal(await child.locator('#trainingDetailQuestions > .practice-review-item').nth(coachIndex).locator('[data-knowledge-training-help]').isVisible(),false);
 async function coachAnswer(wrong){
  const reference=String(coachQuestion.answer).trim();
  if(coachItem.format==='number')await coachPanel.locator('[name=answer]').fill(wrong?'99':reference);
  else if(coachItem.format==='judgment'){const right=/^(正确|对|√|✓)/.test(reference)?'对':'错';await coachPanel.locator('input[name=answer][value="'+(wrong?(right==='对'?'错':'对'):right)+'"]').check();}
  else{const keys=coachQuestion.choices.map(c=>String(c.key)),right=keys.find(k=>k.toUpperCase()===reference.toUpperCase());await coachPanel.locator('input[name=answer][value="'+(wrong?keys.find(k=>k!==right):right)+'"]').check();}
  await coachPanel.locator('form[data-coach-form] button[type=submit]').click();
 }
 await coachPanel.locator('input[name=confidence][value="3"]').check();
 const answerRequests=[];
 const loseAnswerReceipt=async route=>{
  const packet=route.request().postDataJSON();
  if(packet?.channel!=='practice:check')return route.continue();
  answerRequests.push(packet.args[0].operationId);
  if(answerRequests.length>1)return route.continue();
  const committed=await route.fetch();
  assert.equal(committed.ok(),true);
  await route.abort('connectionreset');
 };
 await child.route('**/api/rpc',loseAnswerReceipt);
 try{
  await coachAnswer(true);await coachPanel.locator('.coach-feedback.again').waitFor({timeout:8000});
 }finally{await child.unroute('**/api/rpc',loseAnswerReceipt);}
 assert.equal(answerRequests.length,2);
 assert.ok(answerRequests[0]);
 assert.equal(answerRequests[0],answerRequests[1]);
 assert.equal((await child.evaluate(id=>desktop.practiceState({trainingId:id}),training.id)).items[coachIndex].attempts.length,1);
 checks.push('Lost child answer response retries the same operation and preserves one attempt');
 const hintRequests=[],hintProblem='我不知道要先看哪个数';
 const loseHintReceipt=async route=>{
  const packet=route.request().postDataJSON();
  if(packet?.channel!=='practice:hint')return route.continue();
  hintRequests.push({id:packet.args[0].operationId,problem:packet.args[0].problem});
  if(hintRequests.length>2)return route.continue();
  const committed=await route.fetch();
  assert.equal(committed.ok(),true);
  await route.abort('connectionreset');
 };
 await child.route('**/api/rpc',loseHintReceipt);
 try{
  await coachPanel.getByLabel('哪里卡住了？（选填）').fill(hintProblem,{timeout:3000});
  await coachPanel.locator('[data-coach-hint]').click();
  await coachPanel.locator('[data-coach-recover]').waitFor();
  await child.reload();
  await child.locator('#homeChildPractice').click();
  await coachPanel.locator('.coach-hints li [data-read-content]').first().waitFor();
  await child.waitForFunction(()=>!desktop.isStudentBusy());
 }finally{await child.unroute('**/api/rpc',loseHintReceipt);}
 assert.equal(hintRequests.length,3);
 assert.ok(hintRequests[0].id);
 assert.ok(hintRequests.every(request=>request.id===hintRequests[0].id&&request.problem===hintProblem));
 assert.equal((await child.evaluate(id=>desktop.practiceState({trainingId:id}),training.id)).items[coachIndex].hintLevel,1);
 checks.push('A committed hint reopens after lost responses without consuming the next hint level');
 assert.match(await coachPanel.locator('.coach-hint-head').first().innerText(),/提示 1/);
 await coachAnswer(false);await coachPanel.locator('.coach-feedback.ok').filter({hasText:'提示'}).waitFor();
 await coachPanel.locator('textarea[name=explanation]').fill('我先读题，再一个一个数');
 await coachPanel.locator('textarea[name=hintCheck]').fill('我自己又数了一遍');
 await coachPanel.locator('form[data-coach-explain] button[type=submit]').click();
 await coachPanel.locator('.coach-follow [data-read-content]').waitFor();
 assert.equal((await child.evaluate(id=>desktop.practiceState({trainingId:id}),training.id)).progress.assisted,1);
 await child.locator('.nav-item[data-screen=sGrowth]').click();await child.locator('#sGrowth.active #growthBody .kpi-row').waitFor();
 const childGrowthText=await child.locator('#growthBody').innerText();
 assert.match(childGrowthText,/连续练习/);assert.doesNotMatch(childGrowthText,/正确率|排名|求助后做对/);
 assert.equal(await child.locator('#growthBody .growth-message').count(),0);
 await a.locator('.nav-item[data-screen=sGrowth]').click();await a.locator('#sGrowth.active [data-coach-report-draft]').waitFor();
 await a.waitForFunction(()=>(document.querySelector('#growthBody .kpi-row')?.textContent||'').includes('求助后做对1 次'),null,{timeout:15000});
 assert.equal(await a.locator('.growth-report .weekly-days li').count(),7);
 assert.ok(await a.locator('.growth-report .weekly-topics progress').count()>0);
 await a.locator('[data-coach-report-draft]').click();
 const confirmForm=a.locator('#growthBody form[data-coach-report-confirm]');await confirmForm.waitFor();
 assert.match(await a.locator('#growthBody .growth-report').innerText(),/依据/);
 const currentDetails=a.locator('.growth-report details').filter({has:a.locator('summary',{hasText:'本周作答明细'})}).first();
 await currentDetails.locator('summary').first().click();
 const practiceLink=currentDetails.locator('[data-action=open-training][data-question-key]').first();
 const citedKey=await practiceLink.getAttribute('data-question-key');
 await practiceLink.click();await a.locator('#s7.active').waitFor();
 assert.equal(await a.evaluate(()=>document.activeElement.dataset.questionKey),citedKey);
 await a.locator('.nav-item[data-screen=sGrowth]').click();await confirmForm.waitFor();
 await confirmForm.locator('textarea').fill('你把想法讲给 AI 听，还自己检查了一遍，妈妈看到了！');
 await confirmForm.locator('button[type=submit]').click();
 await a.locator('#growthBody .growth-report .pill.green').waitFor();
 const family=await server.registry.get(first.tenantId);
 const [legacy]=await family.learning.reports(first.studentId);
 const citedPractice=legacy.numbers.evidence.find(item=>item.trainingId===training.id&&item.topicIds.length);
 for(const item of legacy.numbers.evidence)delete item.questionKey;
 legacy.numbers.suggestion={topicId:citedPractice.topicIds[0],ref:citedPractice.ref};
 legacy.citations=[citedPractice.ref];delete legacy.numbers.observations;
 await family.learning.write(legacy);
 await a.evaluate(()=>window.CoachingWorkbench.loadGrowth());
 const oldSource=a.locator('.growth-report details').filter({has:a.locator('summary',{hasText:'AI 观察依据'})});
 await oldSource.locator('summary').click();
 await oldSource.locator('[data-action=open-training]').click();await a.locator('#s7.active').waitFor();
 assert.equal(await a.evaluate(()=>document.activeElement.dataset.questionKey),citedKey);
 await a.locator('.nav-item[data-screen=sGrowth]').click();
 const suggestion=a.locator('.growth-report [data-coach-suggest]').first();
 const suggestedId=await suggestion.getAttribute('data-coach-suggest');
 await suggestion.click();await a.locator('#s6.active').waitFor();
 assert.equal(await a.locator('#trainingTopic').inputValue(),suggestedId);
 assert.equal(await a.evaluate(()=>window.PracticeWorkbench.request().review),true);
 const pointer=(await a.evaluate(()=>window.PracticeWorkbench.request())).reportEvidence;
 assert.equal(pointer.ref,citedPractice.ref);assert.equal(pointer.questionNo,citedPractice.questionNo);
 await a.locator('.nav-item[data-screen=sGrowth]').click();await a.locator('#sGrowth.active .growth-report').waitFor();
 await a.locator('#growthBody select[data-mastery]').first().selectOption('mastered');await a.locator('#toast').filter({hasText:'已更新掌握状态'}).waitFor();
 await child.locator('.nav-item[data-screen=sHome]').click();await child.locator('.nav-item[data-screen=sGrowth]').click();
 await child.locator('#growthBody .growth-message').filter({hasText:'妈妈看到了'}).waitFor();
 assert.ok(await child.locator('#growthBody .growth-message button').count()>=1);
 checks.push('A child answers online, gets a tiered AI hint without the answer, explains to AI; the parent drafts and confirms the weekly report before the child sees it; mastery can be overridden');
 await child.locator('.nav-item[data-screen=sHome]').click();await child.locator('#homeChildPractice').click();await child.locator('#s7.active').waitFor();
 assert.equal(await child.locator('.nav-item[data-screen=s0b]').isVisible(),false);
 assert.equal(await child.evaluate(async id=>{try{await desktop.generatePostPdf(id);return false;}catch(e){return e.status===403;}},paper.id),true);
 await child.locator('.nav-item[data-screen=sHome]').click();
 const visible=await child.evaluate(()=>desktop.listTrainings());assert.ok(visible.length);assert.ok(visible.every(t=>t.status==='approved'));assert.ok(visible.every(t=>t.questions.every(q=>q.answer==='请完成后与家长核对')));
 await child.locator('#homePracticeRecords > summary').click();
 await child.locator('#homePracticeList button[data-id="'+training.id+'"]').click();
 assert.equal(await child.locator('#trainingAnswerDetails').isVisible(),false);
 assert.equal(await child.evaluate(async id=>{try{await desktop.exportTrainingPdf(id,true);return false;}catch(e){return e.status===403;}},training.id),true);
 assert.equal(await child.locator('#practiceDownloadActions > summary').isVisible(),false);
 assert.deepEqual(await child.locator('.nav-item:visible > span:last-child').allTextContents(),['今天','错题再练','我的成长']);
 for (const [index,item] of coachState.items.entries()) {
  if(index===coachIndex||!item.format)continue;
  const panel=child.locator('.coach-panel[data-coach-index="'+index+'"]');
  for(let moved=0;moved<training.questions.length&&!await panel.isVisible();moved++)await child.locator('[data-coach-current] [data-coach-go=next]').click();
  const answer=training.questions[index].answer;
  if(item.format==='number')await panel.locator('[name=answer]').fill(String(answer));
  else {
   const value=item.format==='judgment'?(/^(正确|对|√|✓)/.test(answer)?'对':'错'):String(answer).trim().toUpperCase();
   await panel.locator('input[name=answer][value="'+value+'"]').check();
  }
  await panel.locator('[data-coach-form] button[type=submit]').click();
  await panel.locator('.coach-feedback.ok').waitFor();
 }
 await child.locator('.nav-item[data-screen=sHome]').click();await child.locator('#homeUpload').click();await child.locator('#gradeFiles').setInputFiles({...file,name:'孩子练习作答.png'});await child.waitForFunction(()=>state.gradePages.length===1);await child.locator('#gradeTitle').fill('孩子提交的短练作答');await child.locator('[data-action=save-answer]').click();await child.waitForFunction(()=>state.currentAnswerId&&state.currentAnswer.title==='孩子提交的短练作答');const childAnswerId=await child.evaluate(()=>state.currentAnswerId);
 assert.equal(await child.locator('#aiReviewButton').isVisible(),false);
 assert.equal(await child.locator('#answerTraining').isVisible(),false);
 assert.equal(await child.locator('#reviewPages .lan-touch-order').count(),0);
 assert.equal(await child.locator('#reviewPages [data-action=remove-answer-page]').count(),0);
 await a.locator('.nav-item[data-screen=s1b]').click();await a.waitForFunction(id=>state.answers.some(r=>r.id===id),childAnswerId);
 await a.locator('#answerList [data-action=open-answer-review][data-id="'+childAnswerId+'"]').click();
 await a.locator('#answerTraining').selectOption(training.id);
 await a.locator('#aiReviewButton').click();await a.locator('#confirmDialog[open] #confirmOk').click();await a.locator('#piReviewProgress[data-state=success]').waitFor();await a.locator('[data-action=archive-review]').click();await a.waitForFunction(()=>state.currentAnswer.reviewStatus==='confirmed');
 await a.waitForFunction(id=>state.trainingHistory.find(t=>t.id===id)?.progress.complete===true,training.id);
 await a.locator('#s4 .export-menu > summary').click();const report=a.waitForEvent('download');await a.locator('#s4 [data-action=export-report]').first().click();await(await report).saveAs(path.join(output,'child-review-report.pdf'));assert.ok((await fs.stat(path.join(output,'child-review-report.pdf'))).size>1000);
 await a.locator('.nav-item[data-screen=sGrowth]').click();await a.locator('#sGrowth.active .growth-report .pill.green').waitFor();
 const paperLink=currentDetails.locator('[data-action=open-answer-report][data-id="'+childAnswerId+'"]').last();
 await paperLink.waitFor({state:'attached'});
 await currentDetails.locator('summary').first().click();
 const questionNo=await paperLink.getAttribute('data-question-no');
 await paperLink.click();await a.locator('#s4.active').waitFor();
 assert.equal(await a.evaluate(()=>document.activeElement.querySelector('strong')?.textContent),'第 '+questionNo+' 题');
 await child.reload();await child.waitForFunction(()=>window.__exam2pdfBootComplete&&state.studentReady);assert.equal(await child.evaluate(async id=>(await desktop.getAnswer(id)).reviewStatus,childAnswerId),'confirmed');
 checks.push('Child opens an approved practice, cannot download answers, submits photos; parent grades, links the practice and completes the learning cycle');

 // Add and switch a sibling through the visible roster controls.
 await a.locator('#currentStudentLabel').click();await a.locator('#studentSwitchDialog [data-action=manage-students]').click();await a.locator('#studentNameInput').fill('同家庭第二位学生');await a.locator('#saveStudentButton').click();await a.waitForFunction(()=>state.students.length===2);const sibling=await a.evaluate(()=>state.students.find(s=>s.name==='同家庭第二位学生'));await a.locator('#studentDialog [data-action=close-dialog]').click();
 await switchStudent(a,sibling.id);assert.deepEqual(await a.evaluate(()=>desktop.listPosts()),[]);assert.deepEqual(await a.evaluate(()=>desktop.listAnswers()),[]);
 await a.locator('.nav-item[data-screen=s1b]').click();await a.locator('#gradeFiles').setInputFiles({...file,name:'弟妹作答.png'});await a.waitForFunction(()=>state.gradePages.length===1);await a.locator('#gradeTitle').fill('第二位学生私有作答');await a.locator('[data-action=save-answer]').click();await a.waitForFunction(()=>state.currentAnswer?.title==='第二位学生私有作答');const siblingAnswer=await a.evaluate(()=>state.currentAnswerId);await a.waitForFunction(()=>["success","error"].includes(document.getElementById("piReviewProgress")?.dataset.state)&&!desktop.isStudentBusy(),null,{timeout:60000});
 assert.equal(await child.evaluate(async id=>{try{await desktop.getAnswer(id);return false;}catch{return true;}},siblingAnswer),true);
 assert.equal(await child.evaluate(async id=>{try{await desktop.setActiveStudent(id);return false;}catch(e){return e.status===403;}},sibling.id),true);
 // 明确制造一条未保存判定，单独验证切换学生时的确认。
 await a.locator('#s3 [data-action=add-review-question]').click();
 await a.waitForFunction(()=>state.reviewDraft.length>0&&!desktop.isStudentBusy());
 await a.locator("#currentStudentLabel").click();await a.locator("#studentSwitchList [data-id=\""+first.studentId+"\"]").click();await a.locator("#confirmDialog[open] #confirmOk").click();await a.waitForFunction(id=>state.activeStudentId===id&&state.studentReady&&!studentFocus.changing,first.studentId);assert.equal((await a.evaluate(()=>desktop.listAnswers())).some(r=>r.id===siblingAnswer),false);
 checks.push('A parent creates and switches students; sibling data stays separate and child login cannot switch students');

 // Distinct authenticated sessions editing the same record must not silently overwrite.
 const otherContext=await browser.newContext(),other=await otherContext.newPage();other.on('pageerror',e=>errors.push(e.message));
 await other.goto(server.url+'/login');await other.locator('#username').fill('browser.alpha');await other.locator('#password').fill('browser-strong-123');await other.locator('#submitButton').click();await other.waitForFunction(()=>window.__exam2pdfBootComplete&&state.studentReady);await other.evaluate(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()));
 await a.evaluate(id=>desktop.getPost(id),paper.id);await other.evaluate(id=>desktop.getPost(id),paper.id);
 await a.locator('.nav-item[data-screen=sHome]').click();await a.locator('#sHome [data-screen=s0b]').click();await a.locator('#postList [data-action=rename-post][data-id="'+paper.id+'"]').click();await a.locator('#renameInput').fill('家长已更新的试卷名称');await a.locator('#renameOk').click();await a.waitForFunction(()=>state.posts.some(p=>p.title==='家长已更新的试卷名称'));
 const stale=await other.evaluate(async id=>{try{await desktop.renamePost(id,'过期设备的修改');return 200;}catch(e){return e.status;}},paper.id);assert.equal(stale,409);assert.equal((await other.evaluate(id=>desktop.getPost(id),paper.id)).title,'家长已更新的试卷名称');
 await otherContext.setOffline(true);assert.equal(await other.evaluate(async()=>{try{await desktop.listPosts();return false;}catch{return true;}}),true);await other.locator('#lanConnection[data-state=offline]').waitFor();await otherContext.setOffline(false);await other.reload();await other.waitForFunction(()=>window.__exam2pdfBootComplete&&state.studentReady);assert.equal((await other.evaluate(()=>desktop.listPosts()))[0].title,'家长已更新的试卷名称');await otherContext.close();
 checks.push('Two parent sessions reject stale edits with HTTP409; offline failure preserves data and reconnect reloads the saved record');
}
module.exports={extendedFlows};
