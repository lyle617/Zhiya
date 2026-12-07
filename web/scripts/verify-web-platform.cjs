const {chromium,webkit}=require('playwright'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {startWebServer}=require('../server.cjs');

async function assertViewFocus(page, id) {
  const position = await page.locator('#' + id).evaluate(heading => ({
    focused: document.activeElement === heading,
    top: heading.getBoundingClientRect().top,
    bottom: heading.getBoundingClientRect().bottom,
    viewport: innerHeight
  }));
  assert.ok(position.focused && position.top >= 0 && position.bottom <= position.viewport,
    id + ' must receive visible focus after navigation: ' + JSON.stringify(position));
}

async function verifyDiagnosisOptions(child) {
  await child.evaluate(() => KnowledgeWorkspace.open({ topicIds: ['cnm_p049'] }));
  await child.locator('#knowledgeStart').click();
  const session = child.locator('#knowledgeSession');
  const choices = session.locator('.knowledge-choice');
  await choices.first().waitFor();
  const order = await choices.allTextContents();
  assert.deepEqual(await choices.locator('strong').allTextContents(), ['a.','b.','c.','d.']);
  assert.deepEqual(order.map(text=>text.slice(3)).sort(), ['东', '北', '南', '西']);
  const west = session.getByRole('radio', { name: /^[a-d]\.\s*西$/ });
  const westLabel = order.find(text=>text.endsWith('西')).slice(0,2);
  const diagnosisId = await child.evaluate(async () => (await desktop.listDiagnoses()).find(d => d.targets.length === 1 && d.targets[0] === 'cnm_p049').id);
  await session.locator('[data-knowledge-action=pause]').click();
  await child.locator(`[data-diagnosis="${diagnosisId}"]`).click();
  await west.waitFor();
  assert.deepEqual(await choices.allTextContents(), order);
  await west.press('Space');
  await session.locator('[data-knowledge-action=answer]').press('Enter');
  const feedback = session.getByRole('status');
  await feedback.getByText('做对了', { exact: true }).waitFor();
  assert.ok((await feedback.innerText()).includes('参考答案：'+westLabel+' 西'));
}

async function verifyChildPractice(browser, parent, url) {
  const record = await parent.evaluate(async () => {
    const draft = await desktop.saveTraining({
      topic: '乘法的初步认识', source: '二年级验收题组',
      questions: [{ prompt: '每盘有 3 个苹果，4 盘共有多少个苹果？写出一个乘法算式。', answer: '3 × 4 = 12' }]
    });
    renderTrainingRecord(draft);
    switchScreen('s7');
    return draft;
  });
  assert.equal(await parent.locator('#trainingAnswerDetails').getAttribute('open'),'');
  const fields = parent.locator('#trainingDetailQuestions [data-manual-item]');
  for (const field of await fields.all()) {
    await field.locator('xpath=preceding-sibling::summary').click();
    await field.locator('textarea').fill('逐题核对了相同加数、组数与乘法算式。');
    await field.locator('input').check();
  }
  await parent.locator('#approveTrainingButton').click();
  await parent.waitForFunction(() => state.training?.status === 'approved');
  await parent.evaluate(() => desktop.manageFamilyMember({
    action: 'create', name: '合成二年级学生', username: 'platform.child', role: 'child',
    password: 'platform-child-fixture-123', studentId: state.activeStudentId
  }));

  const context = await browser.newContext({ viewport: { width: 320, height: 400 }, reducedMotion: 'reduce' });
  try {
    const child = await context.newPage();
    await child.goto(url + '/login');
    await child.locator('#username').fill('platform.child');
    await child.locator('#password').fill('platform-child-fixture-123');
    await child.locator('#submitButton').press('Enter');
    await child.waitForURL(url + '/app');
    await child.waitForFunction(id => window.__exam2pdfBootComplete && state.trainingHistory.some(training => training.id === id), record.id);
    await verifyDiagnosisOptions(child);
    await child.locator('.nav-item[data-screen=sHome]').click();
    assert.match(await child.locator('#homeChildPracticeSummary').innerText(), /同题型追练合成卷/);
    assert.equal(await child.locator('#homeChildNext').innerText(), '改这道题');
    assert.match(await child.locator('#homeChildPractice').innerText(), /乘法的初步认识/);
    await child.locator('#homeChildNext').press('Enter');
    const correction = child.locator('#childCorrectionDialog');
    await correction.waitFor();
    assert.equal(await correction.locator('#correctionCompare').isVisible(),false);
    await correction.getByLabel('我这次的答案或想法').fill('我重新读题，把每组的数量写出来了。');
    await correction.locator('#correctionSubmit').click();
    await correction.locator('#correctionFinish').waitFor();
    assert.match(await correction.locator('#correctionSaved').innerText(),/每组的数量/);
    await child.reload();
    await child.getByRole('button',{name:'接着核对'}).click();
    await correction.locator('#correctionFinish').click();
    await correction.locator('#correctionNext').waitFor();
    assert.equal(await correction.locator('#correctionMessage').innerText(),'这道订正已核对。');
    await correction.getByRole('button',{name:'关闭',exact:true}).click();
    await child.locator('#homeChildPractice').press('Enter');
    await assertViewFocus(child, 'trainingDetailTitle');
    assert.equal(await child.locator('#trainingStatusBadge').innerText(), '待拍照交作业');
    assert.equal(await child.locator('#trainingAnswerDetails').isVisible(), false);
    assert.equal(await child.locator('#knowledgeExportAnswers').isVisible(), false);
    assert.match(await child.locator('#practiceChildNext').innerText(), /拍照交给家长|在线题做完/);
    assert.equal(await child.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await child.locator('#practiceChildNext > button').press('Enter');
    await assertViewFocus(child, 'pageTitle');
    assert.equal(await child.locator('#pageTitle').innerText(), '我的作答');
    await child.keyboard.press('Tab');
    assert.equal(await child.locator('#gradeTitle').evaluate(input => document.activeElement === input), true);
    assert.equal(await child.locator('#gradeTraining').inputValue(), record.id);
    const photo=await child.evaluate(()=>{
      const canvas=document.createElement('canvas');
      canvas.getContext('2d').fillText('3 x 4 = 12',15,35);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await child.locator('#gradeFiles').setInputFiles({name:'multiplication.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')});
    await child.waitForFunction(()=>state.gradePages.length===1);
    await child.locator('[data-action="save-answer"]').click();
    await child.waitForFunction(id=>state.answers.some(a=>a.trainingId===id),record.id);
    const submissions=await parent.evaluate(()=>desktop.listAnswers());
    assert.ok(submissions.some(a=>a.trainingId===record.id&&a.reviewStatus==='pending'));
    await child.reload();
    await child.waitForFunction(id=>window.__exam2pdfBootComplete&&state.trainingHistory.some(t=>t.id===id),record.id);
    await child.locator('#homePracticeRecords > summary').click();
    await child.locator('#homePracticeList button[data-id="'+record.id+'"]').click();
    assert.equal(await child.locator('#trainingStatusBadge').innerText(),'已交照片，等家长批阅');
  } finally {
    await context.close();
  }
}

async function verifyPendingReview(page, output) {
  const record=await page.evaluate(async()=>{
    const image=(label)=>{
      const canvas=document.createElement('canvas');
      canvas.width=300;canvas.height=200;
      const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,300,200);
      ctx.fillStyle='black';ctx.font='20px sans-serif';ctx.fillText(label,20,50);
      return {mime:'image/png',base64:canvas.toDataURL('image/png').split(',')[1]};
    };
    const paper=(await desktop.createPost({title:'核对用合成原卷',images:[image('2 + ___ = 4')]})).post;
    const answer=(await desktop.createAnswer({title:'核对用合成作答',linkedPostId:paper.id,images:[image('2 + 1 = 4'),image('4 + 2 = 6')]})).post;
    const item={errorType:'其他',knowledgePoints:[],correctAnswer:'',solutionSummary:'请核对原图',result:'待核对'};
    await desktop.saveAnswerReview(answer.id,[{...item,questionNo:'2-一-53',questionText:'2 + ___ = 4',studentAnswer:'1'},{...item,questionNo:'54',studentAnswer:'2'}],false);
    await loadPosts();
    await openAnswer(answer.id);
    return {id:answer.id,paperId:paper.id};
  });
  await page.setViewportSize({width:820,height:1120});
  const cards=page.locator('#reviewQuestionList .review-question');
  const first=cards.nth(0),second=cards.nth(1);
  assert.equal(await first.locator('.review-stem-text').innerText(),'2 + ___ = 4');
  await first.getByText('核对本题',{exact:true}).click();
  assert.match(await first.locator('.review-question-header').innerText(),/2-一-53/);
  assert.equal(await first.locator('img').count(),0);
  await first.getByRole('button',{name:'查看作答原页 · 第 2 页'}).click();
  const source=page.locator('#imageDialog[open]');
  await source.waitFor();
  assert.equal(await source.locator('#imagePreviewIndex').innerText(),'2 / 2');
  await page.keyboard.press('Escape');
  await source.waitFor({state:'hidden'});
  assert.equal(await first.locator('.review-resolution[open]').count(),1);
  await first.getByLabel('判定',{exact:true}).selectOption('错误');
  await first.getByLabel('正确答案',{exact:true}).fill('2');
  await first.getByRole('button',{name:'应用判定'}).click();
  assert.match(await page.locator('#reviewPendingCount').innerText(),/1 题待核对/);
  await page.locator('[data-review-filter=mistake]').click();
  assert.equal(await first.isVisible(),true);
  assert.equal(await second.isVisible(),false);
  await page.locator('[data-review-filter=pending]').click();
  assert.equal(await first.isVisible(),false);
  assert.equal(await second.isVisible(),true);
  await page.locator('[data-action=save-review-draft]').click();
  await page.waitForFunction(()=>state.currentAnswer.review[0]?.result==='错误');
  const saved=await page.evaluate(id=>desktop.getAnswer(id),record.id);
  assert.deepEqual(saved.review.map(q=>q.result),['错误','待核对']);
  await page.locator('[data-action=archive-review]').click();
  await page.locator('#s4.active #reportSummary').getByText(/待核对 1 题/).waitFor();
  const archived=await page.evaluate(id=>desktop.getAnswer(id),record.id);
  assert.equal(archived.reviewStatus,'confirmed');
  assert.deepEqual(archived.review.map(q=>q.result),['错误','待核对']);
  await page.locator('[data-report-filter=mistake]').click();
  assert.match(await page.locator('#reportQuestions').innerText(),/原始作答：\s*1/);
  await page.locator('[data-report-filter=pending]').click();
  assert.doesNotMatch(await page.locator('#reportQuestions').innerText(),/原始作答/);
  assert.equal(await page.locator('#reportQuestions .report-question-row').count(),1);
  assert.match(await page.locator('#reportQuestions').innerText(),/54/);
  await page.locator('#s4.active [data-action=edit-answer-review]').click();
  await page.locator('[data-review-filter=pending]').click();
  await second.getByText('核对本题',{exact:true}).click();
  assert.match(await second.locator('.review-question-header').innerText(),/54/);
  await second.getByLabel('原始题干',{exact:true}).fill('4 + ___ = 6');
  await page.screenshot({path:path.join(output,'pending-review.png')});
  await second.getByLabel('判定',{exact:true}).selectOption('正确');
  assert.equal(await second.isVisible(),true,'待核对题保留至应用判定');
  await second.getByLabel('正确答案',{exact:true}).fill('2');
  await second.getByRole('button',{name:'应用判定'}).click();
  assert.equal(await second.isVisible(),false,'应用后才退出待核对筛选');
  await page.locator('[data-action=archive-review]').click();
  await page.waitForFunction(()=>state.currentAnswer.reviewStatus==='confirmed');
  await page.locator('#s4.active #reportLinkRow').getByText('查看「核对用合成原卷」').waitFor();
  await page.locator('#s4.active #reportQuestions .review-stem-text').filter({hasText:'4 + ___ = 6'}).waitFor();
  await page.setViewportSize({width:1440,height:1000});
}

async function verifyPracticeTypes(page, output) {
  await page.locator('.nav-item[data-screen=s6]').click();
  await page.locator('#trainingTopic').selectOption('cnm_p014');
  await page.locator('#practiceDetails').evaluate(details=>{details.open=true;});
  await page.locator('#practiceCount').selectOption('3');
  const choice=page.getByRole('checkbox',{name:'选择',exact:true});
  const judgment=page.getByRole('checkbox',{name:'判断',exact:true});
  const match=page.getByRole('checkbox',{name:'与原错题同题型'});
  assert.equal(await match.isVisible(),false);
  await choice.check();
  await judgment.check();
  await page.locator('[data-action=generate-training]').click();
  await page.waitForFunction(()=>state.training?.context?.questionTypes?.join(',')==='choice,judgment'&&state.training.questions.length===3);
  assert.deepEqual(await page.evaluate(()=>state.training.questions.map(q=>[q.questionType,q.origin.kind])),
    [['choice','bank'],['choice','bank'],['judgment','ai']]);
  const record=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');
    canvas.width=440;canvas.height=180;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,440,180);
    ctx.fillStyle='black';ctx.font='20px sans-serif';ctx.fillText('判断：所有立体图形都能滚动。',20,50);
    const image={mime:'image/png',base64:canvas.toDataURL('image/png').split(',')[1]};
    const post=(await desktop.createAnswer({title:'同题型追练合成卷',subject:'数学',images:[image]})).post;
    return desktop.saveAnswerReview(post.id,[{questionNo:'1-一-1',result:'错误',errorType:'概念',
      questionText:'判断：所有立体图形都能滚动。',studentAnswer:'正确',correctAnswer:'错误',
      topicRefs:[{topicId:'cnm_p014',sourceVersion:state.training.context.topic.sourceVersion,status:'confirmed'}]}],true);
  });
  await page.evaluate(()=>loadAnswers());
  await page.locator('.nav-item[data-screen=s5]').click();
  await page.locator('[data-mistake-view=questions]').click();
  await page.locator(`[data-knowledge-diagnose][data-answer-id="${record.id}"]`).click();
  const original=page.locator('#knowledgeOrigin');
  await original.getByText('判断：所有立体图形都能滚动。',{exact:true}).waitFor({timeout:2000});
  await original.getByRole('button',{name:'查看作答原页 · 第 1 页'}).click();
  await page.locator('#imageDialog[open] #imagePreview').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#imageDialog').waitFor({state:'hidden'});
  await page.locator('#knowledgeStart').click();
  await page.locator('#knowledgeSession').getByText('判断：所有立体图形都能滚动。',{exact:true}).waitFor();
  await page.locator('#knowledgeSession [data-knowledge-action=pause]').click();
  const diagnosisId=await page.evaluate(async id=>(await desktop.listDiagnoses()).find(row=>row.origin?.answerId===id).id,record.id);
  await page.locator(`[data-diagnosis="${diagnosisId}"]`).click();
  await page.locator('#knowledgeSession').getByText('判断：所有立体图形都能滚动。',{exact:true}).waitFor();
  await page.locator('.nav-item[data-screen=s6]').click();
  await page.evaluate(({id,no})=>window.PracticeWorkbench.openCause(id,no),{id:record.id,no:'1-一-1'});
  const dialog=page.locator('#practiceCauseDialog[open]');
  await dialog.getByLabel('原错题题型').selectOption('judgment');
  await dialog.getByLabel('具体错因').fill('把球能够滚动的特点套给了所有立体图形');
  await dialog.locator('#practiceCauseReadable').check();
  await dialog.locator('#practiceCauseReference').check();
  await dialog.getByRole('button',{name:'确认错因并用于短练'}).click();
  await match.waitFor();
  await match.check();
  assert.equal(await choice.isDisabled(),true);
  await page.screenshot({path:path.join(output,'practice-types.png')});
  await page.locator('[data-action=generate-training]').click();
  await page.waitForFunction(()=>state.training?.context?.request.matchMistakeType&&state.training.quality.state==='passed');
  assert.deepEqual(await page.evaluate(()=>({
    types:state.training.questions.map(q=>q.questionType),
    source:state.training.context.causes[0].questionText,
    covered:state.training.quality.group.causeCoverage[0].status
  })),{types:['judgment','judgment','judgment'],source:'判断：所有立体图形都能滚动。',covered:'pass'});
  await page.locator('.nav-item[data-screen=s6]').click();
  await match.uncheck();
  assert.equal(await choice.isChecked(),true);
  assert.equal(await judgment.isChecked(),true);
  await choice.uncheck();
  await judgment.uncheck();
  await page.locator('#trainingTopic').selectOption('cnm_p016');
  await page.evaluate(()=>{
    const prepare = desktop.prepareCheckedTraining;
    desktop.prepareCheckedTraining = async (...args)=>{
      desktop.prepareCheckedTraining = prepare;
      await new Promise(resolve=>{window.resumeDraftGeneration=resolve;});
      return prepare(...args);
    };
  });
  const previousId=await page.evaluate(()=>state.training.id);
  await page.locator('#generateTrainingButton').click();
  await page.waitForFunction(()=>Boolean(window.resumeDraftGeneration));
  await page.locator('.nav-item[data-screen=sHome]').click();
  await page.evaluate(()=>window.resumeDraftGeneration());
  await page.waitForFunction(()=>!preparingTraining);
  await page.locator('#sHome.active').waitFor();
  assert.equal(await page.evaluate(()=>state.training.id),previousId);
  await page.locator('#homeDraftPractice').click();
  const chooser=page.getByRole('dialog',{name:'待审核练习'});
  assert.ok(await chooser.locator('[data-action=open-training]').count()>1);
  await chooser.locator('[data-id="'+previousId+'"]').click();
  await page.locator('#s7.active').waitFor();
  assert.equal(await page.evaluate(()=>state.training.id),previousId);
  await page.reload();
  await page.waitForFunction(()=>window.__exam2pdfBootComplete&&state.studentReady&&state.practiceHistoryLoaded);
  await page.locator('.nav-item[data-screen=s6]').click();
  await page.waitForFunction(()=>document.getElementById('trainingTopic').value==='cnm_p016');
}

async function run(engine,name){
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'sun-platform-')),output=path.resolve(__dirname,'../artifacts/platform-'+name);await fs.mkdir(output,{recursive:true});await fs.rm(path.join(output,'result.json'),{force:true});let server,browser,gateway;
 try{
  gateway=await require('./pi-fixture.cjs').startPiFixture();
  server=await startWebServer({dataDir,host:'127.0.0.1',port:0,sub2apiBaseUrl:gateway.baseUrl,sub2apiApiKey:'pi-fixture-key'});browser=await engine.launch({headless:true});let catalogueRequests=0;const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce',colorScheme:'dark'}),page=await context.newPage(),requests=[],errors=[];
  page.on('request',r=>{requests.push(r.url());try{const d=r.postDataJSON();if(d?.channel==='learning:catalog'&&d.args?.[0]?.limit>=1000&&!d.args[0].query&&!d.args[0].grade&&!d.args[0].semester)catalogueRequests++;}catch{}});page.on('pageerror',e=>errors.push(e.message));
  const controlStyle=locator=>locator.evaluate(element=>{
   const style=getComputedStyle(element);
   return ['backgroundColor','borderColor','borderRadius','color','fontSize','fontWeight','minHeight','padding'].map(key=>style[key]);
  });
  await page.goto(server.url);
  assert.match(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),/^light(?: only)?$/);
  const authButton=await controlStyle(page.locator('#submitButton')),authInput=await controlStyle(page.locator('#username'));
  await page.locator('#registerTab').click();await page.locator('#familyName').fill('平台验收家庭');await page.locator('#displayName').fill('合成家长');await page.locator('#username').fill('platform.parent');await page.locator('#password').fill('platform-fixture-123');await page.locator('#submitButton').click();await page.waitForFunction(()=>window.__exam2pdfBootComplete&&state.studentReady);await page.evaluate(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()));
  await page.locator('#sHome [data-screen=s0b]').click();
  assert.deepEqual(await controlStyle(page.locator('[data-action=pick-post-files]')),authButton);
  assert.deepEqual(await controlStyle(page.locator('#postSearch')),authInput);
  await page.locator('#postSearch').focus();
  assert.equal(await page.locator('#postSearch').evaluate(element=>getComputedStyle(element).outlineWidth),'3px');
  await page.waitForFunction(()=>!desktop.isStudentBusy());
  assert.equal(catalogueRequests,Math.ceil(require('../core/taxonomy.cjs').topics.length/1000),'both workspaces should share a single catalogue load');
  assert.equal(requests.some(url=>url.includes('cytoscape')),false);
  await page.locator('.nav-item[data-screen=s6]').click();
  assert.equal(await page.locator('#practiceIncludeZero').isVisible(),false);
  assert.equal(await page.locator('#trainingTopic').inputValue(),'');
  assert.equal(await page.locator('#generateTrainingButton').isDisabled(),true);
  await page.locator('#practiceDetails summary').click();
  assert.equal(await page.locator('#practiceIncludeZero').isVisible(),true);
  assert.equal(await page.locator('#practiceSource').inputValue(),'bank');
  await page.locator('#practiceCount').selectOption('3');
  await page.locator('#trainingTopic').selectOption('cnm_p010');
  await page.locator('#practiceTopicSearch').fill('不存在的知识点');
  await page.waitForFunction(()=>document.querySelector('#trainingTopic option:checked')?.textContent.startsWith('当前已选'));
  assert.equal(await page.locator('#trainingTopic').inputValue(),'cnm_p010');
  await page.locator('#practiceTopicSearch').fill('');
  const types = page.locator('#practiceTypePicker [name=practiceType]');
  for (const type of (await types.all()).slice(0,4)) await type.check();
  assert.equal(await page.locator('#generateTrainingButton').isDisabled(),true);
  assert.match(await page.locator('#practiceRequestStatus').innerText(),/每种题型至少一道/);
  for (const type of (await types.all()).slice(0,4)) await type.uncheck();
  await page.locator('#practiceCount').selectOption('5');
  await page.locator('#practiceDetails summary').click();
  await page.locator('.nav-item[data-screen=s5]').click();
  await page.locator('[data-mistake-view=questions]').click();
  const statusFilter=page.locator('#mistakeFilter');
  assert.equal(await statusFilter.evaluate(el=>getComputedStyle(el).appearance),'base-select');
  await statusFilter.click();
  await page.waitForFunction(()=>document.querySelector('#mistakeFilter').matches(':open'));
  assert.equal(await statusFilter.evaluate(el=>getComputedStyle(el,'::picker(select)').borderTopLeftRadius),await statusFilter.evaluate(el=>getComputedStyle(el).borderTopLeftRadius));
  await page.keyboard.press('Escape');
  assert.equal(await statusFilter.evaluate(el=>el.matches(':open')),false);
  await statusFilter.selectOption('active');
  assert.equal(await statusFilter.inputValue(),'active');
  await page.locator('[data-mistake-view=topics]').click();
  const gradeFilter = page.locator('#knowledgeGrade');
  await page.locator('#knowledgeFinder').evaluate(details=>{details.open=true;});
  const sixthGrade = page.locator('#knowledgeTopics [data-topic=cnm_p136]');
  const middleSchool = page.locator('#knowledgeTopics [data-topic=cnm_001]');
  assert.equal(await gradeFilter.inputValue(), 'primary');
  await sixthGrade.waitFor();
  assert.equal(await middleSchool.count(), 0);
  await page.locator('#knowledgeScreen').click();
  await page.locator('#toast').getByText('先选择年级或册次，再开始整体筛查').waitFor();
  assert.equal(await page.locator('#knowledgeSession').isVisible(), false);
  await gradeFilter.selectOption('');
  await middleSchool.waitFor();
  await gradeFilter.selectOption('6');
  await middleSchool.waitFor({state:'detached'});
  await page.locator('#knowledgeSemester').selectOption('上');
  await page.locator('#knowledgeScreen').click();
  await page.locator('#knowledgeSession [data-knowledge-action=answer]').waitFor();
  const screenDiagnosis = await page.evaluate(async () => (await desktop.listDiagnoses())[0]);
  const targets = await page.evaluate(async id => (await desktop.getDiagnosis(id)).targets, screenDiagnosis.id);
  const semesterTopics = await page.evaluate(async () => (await desktop.knowledgeCatalog({grade:6,semester:'上',limit:1000})).topics.map(topic => topic.id));
  assert.deepEqual(targets.sort(), semesterTopics.sort());
  await page.locator('#knowledgeSemester').selectOption('');
  await gradeFilter.selectOption('primary');
  for(const topic of ['cnm_p001','cnm_p002','cnm_p003'])await page.locator('[data-topic='+topic+']').click();
  await page.waitForFunction(()=>[...document.querySelectorAll('#knowledgeGraph canvas')].some(canvas=>
   canvas.width&&canvas.height&&canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((value,index)=>index%4===3&&value>0)
  ),null,{timeout:5000});
  assert.match(await page.locator('#knowledgeGraphText').textContent(),/硬先修/);
  assert.equal(requests.filter(url=>url.endsWith('/cytoscape.min.js')).length,1);
  for(const remove of await page.locator('#knowledgeSelection [data-remove-topic]').all().then(items=>items.reverse()))await remove.click();
  await page.locator('#knowledgeSearch').fill('图形的拼组');
  await page.locator('[data-topic=cnm_p024]').click();
  assert.ok(await page.locator('#knowledgeStart').evaluate(button=>button.getBoundingClientRect().bottom < document.getElementById('knowledgeGraph').getBoundingClientRect().top));
  await page.waitForFunction(()=>document.querySelector('#knowledgeGraph canvas'));
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>{
   const container=document.getElementById('knowledgeGraph'),graph=container._cyreg.cy;
   const bounds=graph.elements().renderedBoundingBox();
   return bounds.x1>=4&&bounds.y1>=4&&bounds.x2<=container.clientWidth-4&&bounds.y2<=container.clientHeight-4;
  },null,{timeout:2500});
  await page.setViewportSize({width:1440,height:1000});
  await page.evaluate(()=>{
   const prepare=desktop.prepareCheckedTraining;
   window.practicePhases=[];
   desktop.prepareCheckedTraining=(input,progress)=>prepare(input,event=>{
    window.practicePhases.push(event.phase);progress?.(event);
   });
  });
  const streamed=page.waitForResponse(response=>response.request().method()==='POST'&&response.request().postDataJSON()?.channel==='training:prepare-checked');
  await page.locator('#knowledgePractice').click();
  await page.locator('#s6.active').waitFor();
  assert.equal(await page.locator('#trainingTopic').inputValue(),'cnm_p024');
  await page.locator('#practiceDetails > summary').click();
  assert.equal(await page.locator('#practicePresentation').inputValue(),'visual');
  await page.locator('#practiceCount').selectOption('4');
  await page.locator('[data-action=generate-training]').click();
  await page.locator('#piPracticeProgress[data-state=success]').waitFor({state:'attached'});
  await page.locator('#s7.active').waitFor();
  await assertViewFocus(page, 'trainingDetailTitle');
  assert.match((await streamed).headers()['content-type'],/^application\/x-ndjson/);
  assert.deepEqual(await page.evaluate(()=>[...new Set(window.practicePhases)]),['solve','audit']);
  assert.ok(gateway.requests.some(r=>r.kind==='audit'&&r.images));
  assert.equal(await page.locator('#trainingDetailQuestions .knowledge-figure svg').count(),4);
  const beforePrint=await page.evaluate(async()=>{try{await desktop.prepareTrainingPrint(state.training.id);return 200;}catch(error){return error.status;}});
  assert.equal(beforePrint,422);
  const firstDraftId=await page.evaluate(()=>state.training.id);
  await page.locator('.nav-item[data-screen=sHome]').click();
  await page.locator('#homeDraftPractice').click();
  await page.locator('#s7.active').waitFor();
  assert.equal(await page.getByRole('dialog',{name:'待审核练习'}).isVisible(),false);
  assert.equal(await page.evaluate(()=>state.training.id),firstDraftId);
  const quality = await page.evaluate(() => state.training.quality);
  assert.equal(quality.state, 'passed', JSON.stringify(quality));
  assert.equal(await page.locator('#trainingAnswerDetails').getAttribute('open'),'');
  await page.locator('#approveTrainingButton').click();
  await page.waitForFunction(()=>state.training.status==='approved');
  const printRequest=context.waitForEvent('request',request=>request.isNavigationRequest()&&new URL(request.url()).pathname.startsWith('/api/files/'));
  const popup=page.waitForEvent('popup');
  await page.locator('#practiceDownloadActions > summary').click();
  await page.getByRole('button',{name:'打印',exact:true}).click();
  const [request,preview]=await Promise.all([printRequest,popup]);
  const printLink=page.locator('#lanConnection[data-state=download] a');
  assert.equal(new URL(await printLink.getAttribute('href'),server.url).href,request.url());
  const printingFile=await page.request.get(request.url());
  assert.match(printingFile.headers()['content-disposition'],/^inline;/);
  assert.equal((await printingFile.body()).subarray(0,5).toString(),'%PDF-');
  await preview.close();
  await page.locator('.nav-item[data-screen=s5]').click();
  await page.locator('[data-mistake-view=topics]').click();
  await page.locator('#knowledgeSelection [data-remove-topic=cnm_p024]').click();
  await page.locator('#knowledgeSearch').fill('认识长方体');
  await page.locator('#knowledgeTopics [data-topic=cnm_p014]').click();
  await page.locator('#knowledgePractice').click();
  await page.locator('#s6.active').waitFor();
  assert.equal(await page.locator('#trainingTopic').inputValue(),'cnm_p014');
  const diagnosisTypes=page.locator('#practiceTypePicker');
  assert.deepEqual(await page.locator('#practiceCount option').allTextContents(),['3','4','5','6']);
  await diagnosisTypes.getByRole('checkbox',{name:'选择',exact:true}).check();
  await diagnosisTypes.getByRole('checkbox',{name:'判断',exact:true}).check();
  const typedRequest=page.waitForRequest(request=>request.method()==='POST'&&request.postDataJSON()?.channel==='training:prepare-checked');
  await page.locator('[data-action=generate-training]').click();
  const [typedInput]=(await typedRequest).postDataJSON().args;
  assert.equal(typedInput.count,4);
  assert.deepEqual(typedInput.questionTypes,['choice','judgment']);
  await page.waitForFunction(()=>state.training?.context?.topic.id==='cnm_p014');
  assert.deepEqual(await page.evaluate(()=>({count:state.training.questions.length,state:state.training.quality.state,
    types:[...new Set(state.training.questions.map(q=>q.questionType))].sort()})),{count:4,state:'passed',types:['choice','judgment']});
  await page.locator('.nav-item[data-screen=s6]').click();
  await page.locator('#trainingTopic').selectOption('cnm_p024');
  await diagnosisTypes.getByRole('checkbox',{name:'选择',exact:true}).uncheck();
  await diagnosisTypes.getByRole('checkbox',{name:'判断',exact:true}).uncheck();
  await page.locator('#practicePresentation').selectOption('auto');
  await page.locator('#practiceCount').selectOption('4');
  await page.locator('[data-action=generate-training]').click();
  await page.waitForFunction(()=>state.training?.context?.topic.id==='cnm_p024'&&state.training?.status==='draft'&&state.training.context.presentation==='auto');
  await page.locator('#s7.active').waitFor();
  await assertViewFocus(page, 'trainingDetailTitle');
  assert.equal(await page.locator('#practiceChildNext').isVisible(),false);
  assert.equal(await page.locator('#trainingDetailQuestions > li').count(),4);
  assert.equal(await page.locator('#trainingDetailQuestions [data-manual-item]').count(),0);
  assert.equal(await page.locator('#approveTrainingButton').isDisabled(),false);
  assert.equal(await page.locator('#trainingAnswerDetails').getAttribute('open'),'');
  assert.equal(await page.locator('#trainingDetailQuestions .practice-review-answer:visible').count(),4);
  const original=await page.evaluate(async()=>{
    const r=await desktop.prepareCheckedTraining({topicId:'cnm_p014',mode:'bank',count:3,questionTypes:['choice']});
    renderTrainingRecord(r);return r;
  });
  const change=page.locator('[data-item-action=replace]').nth(1);
  await change.locator('xpath=ancestor::details/summary').click();
  await change.click();
  await page.waitForFunction(({id,snapshot})=>state.training?.id===id&&state.training._snapshot!==snapshot,{id:original.id,snapshot:original._snapshot});
  const replaced=await page.evaluate(()=>state.training);
  assert.equal(replaced.status,'draft');
  assert.equal(replaced.quality.state,'passed');
  assert.notEqual(replaced.questions[1].questionId,original.questions[1].questionId);
  assert.equal(replaced.questions[1].itemId,original.questions[1].itemId);
  assert.deepEqual([replaced.questions[0],replaced.questions[2]],[original.questions[0],original.questions[2]]);
  await assert.rejects(page.evaluate(async r=>desktop.reviseTrainingItem(r.id,r._snapshot,{itemId:r.questions[1].itemId,action:'revise'}),original),/练习已变化/);
  const shortDraft=await page.evaluate(async()=>{
    const record=await desktop.prepareCheckedTraining({topicId:'cnm_p016',mode:'bank',count:5});
    if(record.questions.length!==5)throw new Error('题库应自动补到五题');
    const question=record.questions.find(q=>q.questionId==='cnm_p016_q3');
    const draft=await desktop.updateTraining(record.id,[{...question,answer:'999'}]);
    renderTrainingRecord(draft);switchScreen('s7');
    return {id:draft.id,itemId:draft.questions[0].itemId};
  });
  const repair=page.locator('#practiceRepair');
  assert.equal(await repair.innerText(),'自动补题');
  await repair.click();
  await page.waitForFunction(({id,itemId})=>state.training?.id===id&&state.training.questions.length===5&&
    state.training.questions[0].itemId===itemId&&state.training.quality.state==='passed',shortDraft);
  assert.equal(await page.evaluate(()=>state.training.shortage),0);
  assert.equal(await repair.count(),0);
  assert.deepEqual(await page.evaluate(async id=>{
    const saved=(await desktop.listTrainings()).find(training=>training.id===id);
    return [saved.actualCount,saved.shortage,saved.quality.state];
  },shortDraft.id),[5,0,'passed']);
  assert.equal(await page.locator('#approveTrainingButton').isDisabled(),false);
  assert.equal(await page.locator('#trainingAnswerDetails').getAttribute('open'),'');
  await page.locator('#approveTrainingButton').click();
  await page.waitForFunction(()=>state.training.status==='approved');
  await page.evaluate(async()=>{const r=await desktop.prepareCheckedTraining({topicId:'cnm_p013',mode:'bank',count:3});renderTrainingRecord(r);switchScreen('s7');});
  await page.locator('#practiceEvidence summary').click();
  await page.locator('[data-practice-prerequisite="cnm_p012"]').click();
  await page.waitForFunction(()=>document.getElementById('s6').classList.contains('active')&&document.getElementById('trainingTopic').value==='cnm_p012');
  assert.equal(await page.evaluate(()=>state.training.context.topic.id),'cnm_p013','choosing a prerequisite must not rewrite or regenerate the saved practice');
  await page.evaluate(()=>{renderTrainingRecord(state.training);switchScreen('s7');});
  assert.equal(new URL(page.url()).pathname,'/app');
  const plainHtml=await page.request.get(server.url+'/app',{headers:{'accept-encoding':'identity'}});
  const brHtml=await page.request.get(server.url+'/app',{headers:{'accept-encoding':'br'}});
  const metrics={webDocumentBytes:(await plainHtml.body()).length,brotliDocumentBytes:Number(brHtml.headers()['content-length'])};
  const staticResponse=await page.request.get(server.url+'/public/workspace.js'),etag=staticResponse.headers().etag;assert.ok(etag);assert.equal((await page.request.get(server.url+'/public/workspace.js',{headers:{'if-none-match':etag}})).status(),304);
  await page.locator('.skip-link').focus();await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>document.activeElement.id),'workspaceMain');
  assert.match(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),/^light(?: only)?$/);
  assert.equal(await page.locator('#themeToggle, #themeMenu').count(),0);
  const originalStem=await page.locator('.screen.active .knowledge-stem').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  await page.evaluate(()=>{document.documentElement.style.fontSize='200%';});
  await page.evaluate(()=>new Promise(requestAnimationFrame));
  const enlarged=await page.locator('.screen.active .knowledge-stem').first().evaluate(el=>({font:getComputedStyle(el).fontSize,root:getComputedStyle(document.documentElement).fontSize,rootStyle:document.documentElement.style.fontSize,styles:Array.from(document.styleSheets).map(s=>s.href)}));
  assert.ok(parseFloat(enlarged.font)>=originalStem*1.9,'question text must honor200% browser font preferences '+JSON.stringify({originalStem,...enlarged}));
  assert.equal(await page.locator('.brand').evaluate(el=>el.scrollHeight<=el.clientHeight+1),true,'brand text must not be clipped at200%');
  assert.equal(await page.locator('.nav-item > span:last-child').first().evaluate(el=>el.scrollHeight<=el.clientHeight+1),true,'navigation labels must not clip enlarged text');
  await page.screenshot({path:path.join(output,'text-200.png'),fullPage:true});await page.evaluate(()=>document.documentElement.style.fontSize='');
  for(const width of [320,390,820,1440]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'reflow width '+width);}
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:path.join(output,'light.png'),fullPage:true});
  const views=['sHome','s0b','s1b','s5','s6','sSettings'];
  for(const width of [320,390,820,1440]){
   await page.setViewportSize({width,height:1000});
   for(const id of views){
    if(id==='s0b')await page.locator('.nav-item[data-screen=sHome]').click();
    const nav=page.locator(id==='s0b'?'#sHome [data-screen=s0b]':id==='sSettings'?'.header-settings':'.nav-item[data-screen='+id+']');
    const {width:targetWidth,height:targetHeight}=await nav.boundingBox();
    await nav.click();
    if(!['s0b','sSettings'].includes(id))assert.equal(await nav.getAttribute('aria-current'),'page',id);
    assert.equal(await page.locator('#'+id+'.active').isVisible(),true,id);
    assert.ok(targetWidth>=44&&targetHeight>=44,id+' touch target at '+width+': '+targetWidth+'×'+targetHeight);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,id+' reflow at '+width);
   }
   await page.locator('.nav-item[data-screen=sHome]').click();
   await page.screenshot({path:path.join(output,'overview-'+width+'.png'),fullPage:true});
  }
  await page.getByRole('button',{name:'帮助',exact:true}).click();
  await page.getByRole('dialog',{name:'学习流程'}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog',{name:'学习流程'}).waitFor({state:'hidden'});
  await verifyPendingReview(page, output);
  await verifyPracticeTypes(page, output);
  await verifyChildPractice(browser, page, server.url);
  const broken=await context.newPage();broken.on('pageerror',()=>{});await broken.route('**/public/web-bridge.js',route=>route.abort());await broken.goto(server.url+'/app');await broken.waitForTimeout(500);
  assert.equal(await broken.evaluate(()=>window.__exam2pdfBootComplete),false,'missing bridge must fail closed');assert.equal(await broken.locator('#renderFatal').isVisible(),true);assert.doesNotMatch(await broken.locator('body').innerText(),/示范中学/);
  assert.deepEqual(errors,[]);const report={passed:true,engine:name,metrics,etag,initialGraphRequests:0,catalogueRequests,views,reflowWidths:[320,390,820,1440],textScale:200,rootTheme:'light even when OS prefers dark',missingBridge:'blocked',practiceHeadingFocus:true,childPracticeSubmission:{grade:2,viewport:[320,400],keyboard:true,answersHidden:true},output};await fs.writeFile(path.join(output,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 }finally{await browser?.close();await server?.close();await gateway?.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
(async()=>{const name=process.env.WEB_BROWSER||'chromium';if(!['chromium','webkit'].includes(name))throw new Error('WEB_BROWSER仅支持chromium或webkit');await run(name==='webkit'?webkit:chromium,name);})().catch(error=>{console.error(error.stack);process.exitCode=1;});
