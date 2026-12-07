(function(root){
 'use strict';
 const E=value=>root.KnowledgeRender.escape(value),$=id=>document.getElementById(id);
 let options,topics=[],loading,epoch=0,causeRefs=[],causeTopic=null;
 let reviewTopic=null,reportEvidence=null;
 const questionTypeLabels={choice:'选择题',fill:'填空题',judgment:'判断题',calculation:'计算题',application:'应用题',open:'操作与简答题'};
 const viewedQuestions=new Set();
 let checkingRecord;
 const parent=()=>document.documentElement.dataset.lanRole!=='child';
 function pendingManual(record){
  if(!record.quality?.items)return (record.questions||[]).map((q,i)=>({itemId:q.itemId||record.id+':'+i,checks:[{name:'manual_content',status:'unknown',scope:'旧题目需人工核对'}]}));
  return record.quality.items.map(item=>({...item,checks:item.checks.filter(c=>c.status==='unknown'&&!item.manualReview?.notes?.some(n=>n.checkName===c.name&&n.conclusion==='confirmed'&&n.basis))})).filter(item=>item.checks.length);
 }
 function piPending(record){
  const selectedTypes=record.context?.questionTypes||[];
  const requiredChecks=['independent','pi_accuracy','pi_pedagogy'];
  if(selectedTypes.length)requiredChecks.push('pi_question_type');
  return Boolean(record.context&&(record.quality?.group?.status!=='pass'||!record.quality.items?.length||
   record.context.request?.questionTypes!==undefined&&record.questions.length!==record.context.count||
   selectedTypes.some(type=>!record.questions.some(q=>q.questionType===type))||
   record.status!=='approved'&&record.context.causes?.length>0&&record.quality.group?.causeCoverage?.length!==record.context.causes.length||
   record.quality.items.some(item=>requiredChecks.some(name=>!item.checks.some(c=>c.name===name&&c.status==='pass')))));
 }
 function draftProblem(record){
  if(!record.context||record.status==='approved')return null;
  const missing=Math.max(0,(record.requestedCount||record.context.count)-record.questions.length);
  const types=(record.context.questionTypes||[]).filter(type=>!record.questions.some(q=>q.questionType===type)).map(type=>questionTypeLabels[type]);
  const blocked=record.quality?.state==='blocked';
  if(missing||types.length||blocked){
   const complete=record.qualityIntegrity!==false&&record.quality?.state==='passed';
   const have=complete?record.questions.length+' 道题已通过检查':'已有 '+record.questions.length+' 道题';
   const need=missing?'还缺 '+missing+' 道'+(types.length===1&&missing===1?types[0]:'题'):'';
   const coverage=types.length&&!(missing===1&&types.length===1)?'缺少'+types.join('、'):'';
   const failed=(record.quality?.items||[]).flatMap((item,i)=>item.checks.some(c=>c.status==='fail')?['第 '+(i+1)+' 题']:[]);
   const reason=blocked?(failed.length?failed.join('、')+'需修订':'整组题目需修订'):'';
   return {repair:true,summary:[have,need,coverage,reason].filter(Boolean).join('，'),label:missing||types.length?'自动补题':'AI 修订题目'};
  }
  if(record.qualityIntegrity===false||piPending(record))return {repair:false,summary:'题目检查尚未完成',label:'继续检查'};
  return null;
 }
 function qualityLabel(r){return draftProblem(r)?.summary||(r.quality?.state==='passed'?'题目已通过检查':'有题目待核对');}
 function approvalReady(r,{answersViewed,manualComplete=false}={}){return Boolean(r&&r.status!=='approved'&&answersViewed&&r.qualityIntegrity!==false&&r.quality?.state!=='blocked'&&!piPending(r)&&(!pendingManual(r).length||manualComplete));}
 function mount(value){options=value;if($('practiceMatchMistake'))$('practiceMatchMistake').onchange=updateQuestionTypePicker;return root.PracticeWorkbench;}
 function selectedTopic(){return topics.find(t=>t.id===$('trainingTopic')?.value);}
 async function refreshTopics({topicId,fallbackTopic}={}){
  if(!options?.desktop?.knowledgeCatalog)return;
  const token=epoch;
  loading ||= options.desktop.knowledgeCatalog({limit:1000}).then(data=>data.topics);
  try{const catalog=await loading;if(token!==epoch)return;topics=catalog;const select=$('trainingTopic');if(!select)return;
   const chosen=topicId??(select.value||fallbackTopic||''),query=$('practiceTopicSearch')?.value.trim().toLowerCase()||'';
   const matches=topics.filter(t=>!query||[t.id,t.name,t.chapter].join(' ').toLowerCase().includes(query));
   const pinned=topics.find(t=>t.id===chosen&&!matches.includes(t));
   const visible=pinned?[pinned,...matches]:matches;
   select.innerHTML='<option value="">'+(query&&!matches.length?'没有匹配的知识点':'请选择知识点')+'</option>'+
    visible.map(t=>'<option value="'+E(t.id)+'">'+(t===pinned?'当前已选 · ':'')+E(t.name)+' · '+E(t.grade<=9?t.grade+'年级'+t.semester:t.chapter)+'</option>').join('');
   select.value=visible.some(t=>t.id===chosen)?chosen:'';
   renderGoal();
  }catch(error){loading=null;options.toast(error.message||'知识目录读取失败');}
 }
 function updateQuestionTypePicker(){
  const match=$('practiceMatchMistake');
  if(!match)return;
  $('practiceMatchMistakeRow').hidden=!causeRefs.length;
  if(!causeRefs.length)match.checked=false;
  $('practiceTypePicker').querySelectorAll('[name=practiceType]').forEach(input=>{input.disabled=match.checked;});
  if($('practiceMatchHint'))$('practiceMatchHint').textContent=causeRefs.length?'勾选后，本组按原错题的题型出题。':'从错题确认错因后，可按原题题型出题。';
 }
 function renderGoal(){const topic=selectedTopic();if($('practiceGoalSummary'))$('practiceGoalSummary').textContent=topic?'训练目标：'+topic.mastery_criteria.join('；'):'';if(causeTopic&&causeTopic!==topic?.id){causeRefs=[];causeTopic=null;}if($('practiceCauseSummary'))$('practiceCauseSummary').textContent=causeRefs.length?'已选第 '+causeRefs[0].questionNo+' 题的已确认错因。本组将引用该证据。':'';updateQuestionTypePicker();options?.onRequestChange?.();}
 function setCauseRefs(topicId,refs=[]){setReviewTopic(null);causeTopic=refs.length?topicId:null;causeRefs=[...refs];renderGoal();}
 function setReviewTopic(topicId,evidence=null){reviewTopic=topicId||null;reportEvidence=evidence;}
 function readQuestionTypes(picker,count,matchMistakeType=false){
  const questionTypes=picker?Array.from(picker.querySelectorAll('[name=practiceType]:checked'),input=>input.value):[];
  if(!matchMistakeType&&questionTypes.length>count)throw new Error('每种题型至少一道，请增加题数或少选几种题型');
  return questionTypes;
 }
 function request(mode){
  const topic=selectedTopic();if(!topic)throw new Error('请先选择标准知识点');
  const picker=$('practiceTypePicker'),matchMistakeType=Boolean($('practiceMatchMistake')?.checked),count=Number($('practiceCount')?.value||5);
  if(!Number.isInteger(count)||count<3||count>6)throw new Error('请选择 3 到 6 道题');
  const questionTypes=readQuestionTypes(picker,count,matchMistakeType);
  return {topicId:topic.id,mode,count,presentation:$('practicePresentation')?.value||'auto',includeZero:Boolean($('practiceIncludeZero')?.checked),
    causeRefs:[...causeRefs],...(reviewTopic===topic.id?{review:true,...(reportEvidence?{reportEvidence}:{})}:{}),...(picker?{questionTypes,matchMistakeType}:{})};
 }
 function repairNotice(record){
  if(!parent())return '';
  const problem=draftProblem(record);
  if(!problem)return '';
  const id=problem.repair?'practiceRepair':'practiceRecheck';
  const issue=record.quality?.repairIssue;
  const retained=options.desktop.recoverTraining?retainedQuestions(record):[];
  const fits=retained.length>=3&&retained.length<record.context.count&&
   !record.context.questionTypes?.some(type=>!retained.some(q=>q.questionType===type))&&
   !(record.context.causes||[]).some((_,index)=>!record.quality.group?.causeCoverage?.some(coverage=>coverage.causeIndex===index&&coverage.status==='pass'&&coverage.itemIds.some(id=>retained.some(q=>q.itemId===id))));
  return '<div class="practice-shortage"><p>'+E(problem.summary)+'</p>'+
   (issue?'<p>'+E('上次修订或补题未完成。'+issue)+'</p>':'')+
   '<button class="btn primary" type="button" id="'+id+'">'+E(problem.label)+'</button>'+
   (retained.length>0&&retained.length<record.context.count?'<button class="btn" type="button" data-recover-training="fill">保留 '+retained.length+' 题并补缺</button>':'')+
   (fits?'<button class="btn" type="button" data-recover-training="shorten">另存 '+retained.length+' 道合格题</button>':'')+
   (options.onAdjustRequest?'<button class="btn" type="button" id="practiceAdjustRequest"'+(issue?'':' hidden')+'>调整出题要求</button>':'')+
   '<p class="knowledge-note" id="'+id+'Status" role="status" hidden></p></div>';
 }
 function retainedQuestions(record){
  if(record.qualityIntegrity===false)return [];
  const required=['independent','pi_accuracy','pi_pedagogy',...(record.context?.questionTypes?.length?['pi_question_type']:[])];
  const flagged=new Set(record.quality?.group?.status==='fail'?record.quality.group.reviseItemIds:[]);
  return record.questions.filter(q=>{
   const item=record.quality?.items?.find(candidate=>candidate.itemId===q.itemId);
   return item&&!flagged.has(q.itemId)&&!item.checks.some(check=>check.status==='fail')&&required.every(name=>item.checks.some(check=>check.name===name&&check.status==='pass'));
  });
 }
 function checkEvidence(check,question,context){
  if(check.name==='learning_goal'){
   const goals=(context?.criteria||[]).filter(c=>question.criterionIndexes?.includes(c.index)).map(c=>c.text).join('、');
   return '完成本题需要用到'+(goals?'“'+goals+'”':'本题列出的学习目标');
  }
  if(check.name==='reading_load')return '题干中的词语和句子在孩子的独立阅读范围内';
  if(question.figure||question.choices?.some(c=>c.figure))return '已按图中的数量或位置独立作答，结果与参考答案一致';
  if(question.choices?.length)return '已逐项核对选项，只有参考选项符合题意';
  return '已根据题干条件独立作答，结果与参考答案一致';
 }
 function manualFields(item,question,index,context){
  return item.checks.map(check=>{
   const evidence=checkEvidence(check,question,context);
   return '<fieldset data-manual-item="'+E(item.itemId)+'" data-manual-check="'+E(check.name)+'"><legend>第 '+(index+1)+' 题 · '+E(check.scope)+'</legend>'+
    (check.reason?'<p>'+E(check.reason)+'</p>':'')+
    '<label class="practice-confirm-check"><input type="checkbox" value="'+E(evidence)+'"> '+E(evidence)+'</label>'+
    '<label class="practice-basis">补充依据（选填）<textarea rows="2" maxlength="240"></textarea></label></fieldset>';
  }).join('');
 }
 function manualNotes(item){
  const fields=[...document.querySelectorAll('[data-manual-item]')].filter(field=>field.dataset.manualItem===item.itemId);
  return item.checks.flatMap(check=>{
   const field=fields.find(field=>field.dataset.manualCheck===check.name);
   const box=field?.querySelector('input');
   if(!box?.checked)return [];
   const extra=field.querySelector('textarea')?.value.trim();
   return [{checkName:check.name,conclusion:'confirmed',basis:[box.value,extra].filter(Boolean).join('。').slice(0,400)}];
  });
 }
 function manualBasis(item){return manualNotes(item).length===item.checks.length;}
 function readManual(record){return pendingManual(record).map(item=>{
  const notes=manualNotes(item);
  if(notes.length!==item.checks.length)throw new Error('请逐项核对本题仍待确认的内容');
  return {itemId:item.itemId,notes};
 });}
 function itemActions(record,itemId,needsRepair=false){
  if(!parent()||!record.context||record.status==='approved'||!options.desktop.reviseTrainingItem)return '';
  if(options.desktop.submitPracticeItemJob)return '<details class="practice-check-details"'+(needsRepair?' open':'')+'><summary>题目有问题</summary><div class="knowledge-actions">'+
   [['replace','自动修好这题'],['recheck','重新复核原题'],['revise','AI 修订']].map(([action,label])=>'<button type="button" class="btn small-btn'+(action==='replace'&&needsRepair?' primary':'')+'" data-item-action="'+action+'" data-item-id="'+E(itemId)+'">'+label+'</button>').join('')+
   (options.onEditItem?'<button type="button" class="btn small-btn" data-edit-practice-item="'+E(itemId)+'">编辑本题并重新检查</button>':'')+
   '</div><details class="practice-recheck-note"><summary>添加复核备注（选填）</summary><textarea maxlength="200" rows="2" aria-label="复核备注（选填）"></textarea></details><p data-item-feedback role="status" hidden></p></details>'+
   '<div class="item-job-progress" data-item-job="'+E(itemId)+'" hidden><div class="pi-progress" role="status"></div><button class="btn small-btn" type="button" hidden></button></div>';
  return '<details class="practice-check-details"><summary>题目有问题</summary><div class="knowledge-actions">'+
    '<button type="button" class="btn small-btn" data-item-action="revise" data-item-id="'+E(itemId)+'">题目或答案有误，请 AI 修订</button>'+
    '<button type="button" class="btn small-btn" data-item-action="replace" data-item-id="'+E(itemId)+'">图示不清楚，请系统换题</button></div><p data-item-feedback role="status" hidden></p></details>';
 }
 function paintItemJobs(){
  const record=options?.getRecord?.();if(!record||!options.desktop.submitPracticeItemJob)return;
  const jobs=options.itemJobs(record),busy=jobs.some(job=>job.state==='pending');
  for(const panel of document.querySelectorAll('[data-item-job]')){
   const job=jobs.find(job=>job.itemId===panel.dataset.itemJob);
   panel.hidden=!job;
   if(job){panel.dataset.state=job.state;root.PiWorkspace.paintJob(panel.firstElementChild,job);}
   const details=panel.previousElementSibling;
   for(const button of details.querySelectorAll('[data-item-action]')){
    if(button.dataset.submitting)continue;
    const retry=job?.action===button.dataset.itemAction&&['failed','rejected'].includes(job.state);
    button.disabled=busy;button.dataset.retryId=retry?job.id:'';
    const label={recheck:'重新复核原题',revise:'AI 修订',replace:'自动修好这题'}[button.dataset.itemAction];
    const value=retry?(job.state==='failed'?'重试 · '+label:button.dataset.itemAction==='replace'?'尝试其他候选':'再次 · '+label):label;
    if(button.textContent!==value)button.textContent=value;
   }
   const next=panel.lastElementChild;
   next.hidden=!job||!['failed','rejected'].includes(job.state);
   if(!next.hidden){
    const action=job.state==='rejected'?'replace':job.action;
    const label=job.state==='rejected'?'尝试其他候选':'重试请求';
    if(next.textContent!==label)next.textContent=label;
    next.disabled=busy;
    next.onclick=()=>details.querySelector('[data-item-action="'+action+'"]').click();
   }
  }
  updateApproval();
 }
 function updateApproval(){
  if(!options)return;
  const record=options.getRecord(),pending=record?pendingManual(record):[];
  const complete=new Set(pending.filter(manualBasis).map(item=>item.itemId));
  const remaining=pending.length-complete.size;
  if(options.inlineReview)$('trainingDetailQuestions').querySelectorAll('[data-review-status]').forEach(label=>{
   const done=complete.has(label.dataset.reviewStatus);
   const next=done?'已核对':'待核对';
   if(label.textContent!==next)label.textContent=next;
   label.classList.toggle('needs-review',!done);
  });
  const answersViewed=options.getViewed()||Boolean(options.inlineReview&&record?.questions.every((_,index)=>viewedQuestions.has(index)));
  const ready=parent()&&checkingRecord!==record&&!options.itemJobs?.(record).some(job=>job.state==='pending')&&approvalReady(record,{answersViewed,manualComplete:remaining===0});
  const button=$('approveTrainingButton');
  if(button)button.disabled=!ready||button.dataset.saving==='true';
  if(button&&options.inlineReview)button.hidden=!ready;
  const status=$('practiceReviewProgress');
  if(status&&record){
   const message=record.status==='approved'?'已发布':record.qualityIntegrity===false?'需要重新检查':record.quality?.state==='blocked'?'有问题需修订':
    piPending(record)?'AI 验收待重查':remaining?remaining+' 题待核对':!answersViewed?'待查看参考答案':'可以发布';
   if(status.textContent!==message)status.textContent=message;
   if(options.inlineReview)status.hidden=Boolean(draftProblem(record))||ready;
  }
  const reviewButton=$('practiceResumeReview');
  if(reviewButton){
   reviewButton.hidden=!record||record.status==='approved'||ready||record.qualityIntegrity===false||record.quality?.state==='blocked'||piPending(record);
   reviewButton.textContent=remaining?(complete.size?'继续核对':'开始核对'):'查看参考答案';
  }
 }
 function resumeReview(){
  const record=options.getRecord();
  if(!record)return;
  const next=pendingManual(record).find(item=>!manualBasis(item));
  const field=next&&document.querySelector('[data-manual-item="'+next.itemId+'"]');
  if(field){
   const details=field.closest('details');
   details.open=true;
   details.querySelector('summary').focus({preventScroll:true});
   details.closest('li').scrollIntoView({block:'start'});
  }else{
   const details=$('trainingAnswerDetails');
   details.open=true;
   details.querySelector('summary').focus();
  }
 }
 function prerequisiteHtml(context){
  if(!context?.prerequisites?.length)return '';
  return '<section class="knowledge-evidence"><h4>本组先修依据</h4><p class="knowledge-note">可根据已有证据选择先补基础，再回到本组目标。</p><ul>'+context.prerequisites.map(p=>{
   const name=topics.find(t=>t.id===p.topicId)?.name||p.topicId;
   const state={weak:'薄弱',mastered:'掌握',unknown:'未知'}[p.state]||'未知';
   const evidence=p.evidenceSource==='direct'?'直接作答：'+state:p.evidenceSource==='inferred'?'关系推断：可能掌握，未直接作答':'未知：尚无直接作答证据';
   return '<li>'+E(name)+' · '+E(p.strength==='hard'?'必要先修':'建议先修')+' · '+E(evidence)+(p.reason?' · '+E(p.reason):'')+' <button class="btn small-btn" type="button" data-practice-prerequisite="'+E(p.topicId)+'">先练这个知识点</button></li>';
  }).join('')+'</ul>'+(context.prerequisitesTruncated?'<p class="knowledge-note">这里只展示前8项先修，可在知识诊断中查看完整关系。</p>':'')+'</section>';
 }
 function checkLine(check){
  return '<li><strong>'+E({pass:'已检查',fail:'发现问题',unknown:'需人工核对'}[check.status]||check.status)+'</strong> · '+E(check.scope)+(check.reason?'：'+E(check.reason):'')+'</li>';
 }
 function inlinePrerequisites(context){
  return (context?.prerequisites||[]).map(item=>{
   const name=topics.find(topic=>topic.id===item.topicId)?.name||item.topicId;
   const evidence=item.evidenceSource==='direct'?({weak:'作答显示薄弱',mastered:'作答显示已掌握'}[item.state]||'已作答') :
    item.evidenceSource==='inferred'?'关系推断 · 可能掌握':'尚无直接作答';
   return '<li><span><strong>'+E(name)+'</strong><small>'+E(item.strength==='hard'?'必要先修':'建议先修')+' · '+E(evidence)+'</small></span>'+
    '<button class="btn small-btn" type="button" data-practice-prerequisite="'+E(item.topicId)+'">先练此项</button></li>';
  }).join('');
 }
 function renderInlineReview(record,host){
  const list=$('trainingDetailQuestions');
  const isParent=parent();
  viewedQuestions.clear();
  list.classList.add('practice-review-list');
  const R=root.KnowledgeRender;
  const context=record.context,items=new Map((record.quality?.items||[]).map(item=>[item.itemId,item]));
  const pending=new Map(pendingManual(record).map(item=>[item.itemId,item]));
  const canReview=isParent&&record.status!=='approved'&&record.qualityIntegrity!==false&&record.quality?.state!=='blocked'&&!piPending(record);
  const group=record.quality?.group,rejected=record.quality?.rejected||[];
  host.innerHTML=!isParent?'':(repairNotice(record)||(record.shortage?'<p class="practice-shortage" role="status">本组提供 '+E(record.actualCount)+' 题，原选 '+E(record.requestedCount)+' 题。</p>':''))+
   (record.restoredStatus==='approved'&&record.status!=='approved'?'<p class="practice-shortage">导入的练习需重新检查并确认后发布。</p>':'')+
   (context?'<details id="practiceEvidence" class="practice-evidence"><summary>学习目标与检查'+
    (context.prerequisites?.length?' <small>'+context.prerequisites.length+' 项先修</small>':'')+'</summary>'+
    '<ul class="practice-goals">'+(context.criteria||[]).map(criterion=>'<li>'+E(criterion.text)+'</li>').join('')+'</ul>'+
    (context.materials?.length?'<details><summary>教材与练习册来源</summary><ul>'+context.materials.map(page=>{
      const label=[page.title,page.edition,page.unit,page.printedPage?'印刷第 '+page.printedPage+' 页':'','PDF 第 '+page.pdfPage+' 页'].filter(Boolean).join(' · ');
      if(page.library==='textbooks'&&/^[a-f0-9]{64}$/.test(page.bookId)&&Number.isSafeInteger(page.pdfPage))
       return '<li>'+E(label)+' <button class="btn small-btn" type="button" data-action="open-book-page" data-book="'+page.bookId+'" data-page="'+page.pdfPage+'" data-label="'+E(label)+'">查看原页</button></li>';
      const preview=page.library==='public'&&['textbook','workbook'].includes(page.kind)&&/^[0-9a-f]{64}$/.test(page.contentHash)
        ? ' <button class="btn small-btn" type="button" data-action="preview-material" data-hash="'+page.contentHash+'" data-label="'+E(label)+'" aria-label="'+E('查看原页 '+label)+'">查看原页</button>' : '';
      return '<li>'+E(label)+preview+'</li>';
    }).join('')+'</ul></details>':'')+
    (group?'<ul class="practice-goals">'+checkLine({scope:'AI 题组验收',...group})+'</ul>':'')+
    (group?.causeCoverage?.length?'<ul class="practice-goals">'+group.causeCoverage.map(entry=>{
     const numbers=entry.itemIds.map(id=>record.questions.findIndex(question=>question.itemId===id)+1).filter(Boolean);
     return checkLine({scope:'错因 '+(entry.causeIndex+1)+(numbers.length?' · 第 '+numbers.join('、')+' 题':''),status:entry.status,reason:entry.reason});
    }).join('')+'</ul>':'')+
    (rejected.length?'<details><summary>退回的题库候选</summary><ul>'+rejected.map(item=>'<li>'+E(item.reason)+'</li>').join('')+'</ul></details>':'')+
    (context.weeklyEvidence?'<p>周报依据 · '+E(context.request.reportEvidence.ref)+' · '+E(context.weeklyEvidence.day)+' · '+E(context.weeklyEvidence.source)+' 第 '+E(context.weeklyEvidence.questionNo)+' 题</p><p>'+E(context.weeklyEvidence.prompt)+'</p>':'')+
    '<ul class="practice-prerequisites">'+inlinePrerequisites(context)+'</ul>'+
    (context.prerequisitesTruncated?'<p class="knowledge-note">其余先修可在知识诊断查看。</p>':'')+
   '</details>':'');
  list.innerHTML=record.questions.map((question,index)=>{
   const itemId=question.itemId||record.id+':'+index;
   const item=items.get(itemId),checks=item?.checks||[{status:'unknown',scope:'旧题目需人工核对'}];
   const needsReview=canReview&&pending.has(itemId);
   const failed=checks.some(check=>check.status==='fail');
   const label=failed?'需修订':item?.manualReview?.notes?.length?'已人工核对':pending.has(itemId)?'待核对':'已检查';
   const visibleQuestion={...question,selectionReason:null,topicName:question.topicName===record.topic?null:question.topicName};
   const statusTarget=needsReview?' data-review-status="'+E(itemId)+'"':'';
   return '<li class="practice-review-item" tabindex="-1" data-question-key="'+E(question.questionId||record.id+':'+index)+'"><header class="practice-review-heading"><h3>第 '+(index+1)+' 题</h3>'+
    (isParent?'<span'+statusTarget+' class="practice-item-status '+(failed?'has-error':pending.has(itemId)?'needs-review':'')+'">'+label+'</span>':'')+'</header>'+
    '<div class="practice-review-content"><div class="practice-review-question">'+R.questionHtml(visibleQuestion)+'</div>'+
    (isParent?'<div class="practice-review-answer">'+R.answerHtml(question)+'</div>':'')+'</div>'+
    '<div class="practice-question-tools">'+(isParent?'<details class="practice-check-details"'+(failed?' open':'')+'><summary>检查记录</summary><ul>'+checks.map(checkLine).join('')+'</ul></details>':'')+
    itemActions(record,itemId,failed)+'<button class="btn ghost small-btn" type="button" data-knowledge-training-help="'+index+'">AI 求助</button></div>'+
    (needsReview?'<details class="practice-manual" data-review-index="'+index+'" name="practice-manual-review"><summary>核对本题</summary>'+
     manualFields(pending.get(itemId),question,index,context)+'</details>':'')+'</li>';
  }).join('');
  list.oninput=updateApproval;
  list.onchange=updateApproval;
  options.renderMath?.(list);
 }
 function rememberVisibleAnswers(event){
  const detail=event.target;
  if(detail.matches?.('.practice-manual')&&detail.open){
   viewedQuestions.add(Number(detail.dataset.reviewIndex));
   updateApproval();
  }
 }
 function renderQuality(record){
  const host=$('practiceQualityReport');if(!host)return;host.hidden=!parent();
  if(options.inlineReview){
   renderInlineReview(record,host);
   $('trainingDetailQuestions').addEventListener('toggle',rememberVisibleAnswers,true);
  }
  if(!parent())return;
  const pending=new Map(pendingManual(record).map(i=>[i.itemId,i]));
  const context=record.context,shortage=record.shortage||0;
  if(!options.inlineReview)host.innerHTML='<div class="section-head"><div><h3>题目检查与学习目标</h3><p class="muted small">'+E(qualityLabel(record))+'。检查范围和人工核对分别记录。</p></div><span class="pill '+(record.quality?.state==='passed'?'green':'amber')+'">'+E({passed:'已检查',needs_review:'待核对',blocked:'需修订'}[record.quality?.state]||'历史记录')+'</span></div>'+
   (context?'<p class="knowledge-note">'+E(context.topic.name)+' · '+E(context.evidenceKind==='confirmed_cause'?'基于已确认错因':'一般巩固')+' · '+E(context.criteria.map(c=>c.text).join('；'))+'</p>':'')+
   (record.restoredStatus==='approved'&&record.status!=='approved'?'<p class="knowledge-note" role="status">备份保留了原审核记录；本次导入需重新检查并确认后发布。</p>':'')+prerequisiteHtml(context)+
   (repairNotice(record)||(shortage?'<p class="knowledge-note" role="status">请求 '+record.requestedCount+' 题，实际提供 '+record.actualCount+' 题。</p>':''))+
   '<div class="practice-quality-grid">'+record.questions.map((q,index)=>{const item=record.quality?.items?.find(i=>i.itemId===q.itemId)||{itemId:q.itemId||record.id+':'+index,checks:[{name:'manual_content',status:'unknown',scope:'历史草稿未做新版检查'}]};
    const passed=item.checks.filter(c=>c.status==='pass'),issues=item.checks.filter(c=>c.status!=='pass');
    return '<section class="knowledge-evidence"><h4>第 '+(index+1)+' 题 · '+E({bank:'原题库',adapted:'有来源改写',ai:'AI 原创',structured:'程序生成',manual:'人工题目',legacy:'历史题目'}[q.origin?.kind]||String(record.source||'').replace(/(^|[^A-Za-z])Pi(?![A-Za-z])/g,'$1AI'))+'</h4><p class="knowledge-note">'+E(q.purpose||'请核对本题训练目标')+'</p>'+(issues.length?'<ul>'+issues.map(checkLine).join('')+'</ul>':'<p class="knowledge-note">当前检查范围已通过，发布前请核对题目与答案。</p>')+(passed.length?'<details><summary>已完成 '+passed.length+' 项检查</summary><ul>'+passed.map(checkLine).join('')+'</ul></details>':'')+(item.manualReview?'<p class="knowledge-note">家长已记录人工核对；原自动检查状态保留。</p>':'')+
     (pending.has(item.itemId)&&record.status!=='approved'&&record.quality?.state!=='blocked'&&record.qualityIntegrity!==false&&!piPending(record)?manualFields(pending.get(item.itemId),q,index,context):'')+itemActions(record,item.itemId)+'</section>';}).join('')+'</div><div class="knowledge-actions">'+(record.context&&record.status!=='approved'&&!draftProblem(record)?'<button class="btn" type="button" id="practiceRecheck">重新检查当前题目</button><p id="practiceRecheckStatus" class="knowledge-note" role="status"></p>':'')+'</div>';
  host.oninput=updateApproval;host.onchange=updateApproval;
  host.onclick=async event=>{const button=event.target.closest('[data-practice-prerequisite]');if(!button)return;const token=epoch;try{if($('practiceTopicSearch'))$('practiceTopicSearch').value='';await refreshTopics();if(token!==epoch)return;const id=button.dataset.practicePrerequisite;if(!topics.some(t=>t.id===id))throw new Error('请在知识诊断中重新选择先修知识点');$('trainingTopic').value=id;causeRefs=[];causeTopic=null;renderGoal();options.onSelectPractice?.();}catch(error){options.toast(error.message);}};
  const runCheck=async (event,repair,request)=>{
   const token=epoch,status=request?event.currentTarget.closest('details').querySelector('[data-item-feedback]'):$(repair?'practiceRepairStatus':'practiceRecheckStatus');
   const controls=[...['practiceRepair','practiceRecheck','practiceAdjustRequest','approveTrainingButton'].map($).filter(Boolean),...document.querySelectorAll('[data-item-action]')];
   if(checkingRecord===record)return;
   checkingRecord=record;
   for(const control of controls)control.disabled=true;
   status.hidden=false;status.textContent=request?(request.action==='replace'?'正在寻找同知识点、同题型的新题…':'AI 正在修订这道题…'):repair?'AI 正在准备修订和补题…':'正在检查本组题目…';
   try{
    const progress=event=>{const message=root.PiWorkspace.practicePhase[event.phase];if(message&&token===epoch)status.textContent=message;};
    const result=await root.PiWorkspace.run('practice',()=>request?options.desktop.reviseTrainingItem(record.id,record._snapshot,request,progress):
     options.desktop[repair?'repairTraining':'recheckTraining'](record.id,record._snapshot,progress),{pending:status.textContent,success:r=>qualityLabel(r)});
    if(token===epoch&&options.getRecord()?.id===record.id){
     await options.onTraining(result);
     if(repair||request){
      const remaining=result.quality?.state==='blocked'||result.shortage||piPending(result);
      options.toast(remaining?(result.quality?.repairIssue||'草稿已更新，仍有题目待处理。'):'题目已更新，请核对后发布。');
      ($('practiceRepair')||$('trainingAnswerDetails')?.querySelector('summary'))?.focus({preventScroll:true});
     }
    }
   }catch(error){if(token===epoch){status.textContent=error.message;if($('practiceAdjustRequest'))$('practiceAdjustRequest').hidden=false;}}
   finally{if(checkingRecord===record)checkingRecord=null;if(token===epoch){for(const control of controls)if(control.isConnected)control.disabled=false;updateApproval();}}
  };
  if($('practiceRecheck'))$('practiceRecheck').onclick=event=>runCheck(event,false);
  if($('practiceRepair'))$('practiceRepair').onclick=event=>runCheck(event,true);
  if($('practiceAdjustRequest'))$('practiceAdjustRequest').onclick=()=>options.onAdjustRequest(record);
  const actionHost=options.inlineReview?$('trainingDetailQuestions'):host;
  actionHost.querySelectorAll?.('[data-edit-practice-item]').forEach(button=>button.onclick=()=>options.onEditItem(record,button.dataset.editPracticeItem));
  host.querySelectorAll?.('[data-recover-training]').forEach(button=>button.onclick=()=>options.onRecoverDraft(record,button.dataset.recoverTraining==='fill'));
  actionHost.querySelectorAll?.('[data-item-action]').forEach(button=>{
   button.onclick=async event=>{
    const {itemAction:action,itemId,retryId}=button.dataset;
    if(!options.desktop.submitPracticeItemJob)return runCheck(event,false,{action,itemId});
    const details=button.closest('.practice-check-details'),feedback=details.querySelector('[data-item-feedback]');
    button.disabled=true;button.dataset.submitting='true';feedback.hidden=true;
    try{
     const note=details.querySelector('textarea').value.trim();
     const job=await options.desktop.submitPracticeItemJob({trainingId:record.id,snapshot:record._snapshot,itemId,action,...(retryId?{retryId}:{}),...(action==='recheck'&&note?{note}:{})});
     if(tokenForRecord())options.onItemJob(job);
    }catch(error){if(tokenForRecord()){feedback.hidden=false;feedback.textContent=error.status===409?error.message:'请求状态未确认，正在重新查询。'+(error.status?' '+error.message:'');}}
    finally{delete button.dataset.submitting;if(tokenForRecord()){paintItemJobs();void options.refreshItemJobs();}}
    function tokenForRecord(){return options.getRecord()===record;}
   };
  });
  updateApproval();
  paintItemJobs();
 }
 async function confirmManual(record){const items=readManual(record);if(!items.length)return record;return options.desktop.confirmManualTraining(record.id,items,record._snapshot);}
 async function openCause(answerId,questionNo){
  if(!parent())return;const token=epoch,record=await options.desktop.getAnswer(answerId);if(token!==epoch)return;const q=record.review.find(i=>i.questionNo===questionNo);if(!q)return;
  let dialog=$('practiceCauseDialog');if(!dialog){dialog=document.createElement('dialog');dialog.id='practiceCauseDialog';dialog.className='knowledge-dialog';document.body.append(dialog);}dialog.setAttribute('aria-labelledby','practiceCauseTitle');
  const refs=(q.topicRefs||[]).filter(r=>r.status==='confirmed');
  const imageUrl=file=>options.desktop.mediaUrl?options.desktop.mediaUrl(record.id,file):'exam2pdf-media://'+encodeURIComponent(record.id)+'/'+encodeURIComponent(file);
  const sourceType=q.causeConfirmation?.questionType||q.questionType;
  const typeField=$('practiceTypePicker')?'<label>原错题题型<select id="practiceCauseQuestionType"><option value="">按原题识别</option>'+
    Object.entries(questionTypeLabels).map(([value,label])=>'<option value="'+value+'"'+(sourceType===value?' selected':'')+'>'+label+'</option>').join('')+'</select></label>':'';
  dialog.innerHTML='<h2 id="practiceCauseTitle">核对原题与具体错因</h2><p>第 '+E(questionNo)+' 题 · 学生原答：'+E(q.studentAnswer||'未填写')+'</p>'+(q.questionText?'<p>'+E(q.questionText)+'</p>':'')+'<details><summary>查看原作答图片</summary>'+(record.pageOrder||[]).map((f,i)=>'<img src="'+E(imageUrl(f))+'" alt="原作答第'+(i+1)+'页" loading="lazy" style="width:100%;height:auto">').join('')+'</details><p>参考答案：'+E(q.correctAnswer||'未填写')+'</p><p>'+E(q.solutionSummary||'')+'</p><form id="practiceCauseForm"><label>错因类别<select id="practiceCauseType">'+['概念','计算','审题','方法','其他'].map(v=>'<option'+(v===q.errorType?' selected':'')+'>'+v+'</option>').join('')+'</select></label>'+typeField+'<label>具体错因<textarea id="practiceCauseNote" required maxlength="200" placeholder="例如：漏掉开走这一条件">'+E(q.causeConfirmation?.note||'')+'</textarea></label><label><input id="practiceCauseReadable" type="checkbox" required> 已核对题意和学生原答，图片可辨认</label><label><input id="practiceCauseReference" type="checkbox" required> 已核对参考解法和判定</label><p id="practiceCauseStatus" role="status"></p><div class="knowledge-actions"><button class="btn primary" type="submit" '+(record.reviewStatus!=='confirmed'||!refs.length?'disabled':'')+'>确认错因并用于短练</button><button class="btn" type="button" id="practiceCauseClose" autofocus>取消</button></div></form>';
  $('practiceCauseClose').onclick=()=>dialog.close();$('practiceCauseForm').onsubmit=async event=>{event.preventDefault();if(token!==epoch)return;const button=dialog.querySelector('[type=submit]');button.disabled=true;try{const saved=await options.desktop.confirmLearningCause({answerId,questionNo,reviewRevision:record.reviewRevision,errorType:$('practiceCauseType').value,note:$('practiceCauseNote').value,questionType:$('practiceCauseQuestionType')?.value||undefined,legacyReadableChecked:$('practiceCauseReadable').checked,legacyReferenceChecked:$('practiceCauseReference').checked});if(token!==epoch)return;const targetTopic=refs[0].topicId;if($('practiceTopicSearch'))$('practiceTopicSearch').value='';await refreshTopics();if(token!==epoch)return;$('trainingTopic').value=targetTopic;causeTopic=targetTopic;causeRefs=[{answerId,questionNo,reviewRevision:saved.reviewRevision}];renderGoal();dialog.close();options.onSelectPractice?.();options.toast('错因已确认，已作为本组短练依据');}catch(error){$('practiceCauseStatus').textContent=error.message;button.disabled=false;}};dialog.showModal();
 }
 function reset(){epoch++;causeRefs=[];causeTopic=null;reviewTopic=null;if($('trainingTopic'))$('trainingTopic').value='';if($('practiceTopicSearch'))$('practiceTopicSearch').value='';$('practiceCauseDialog')?.close();if($('practiceQualityReport'))$('practiceQualityReport').replaceChildren();void refreshTopics();}
 root.PracticeWorkbench={mount,refreshTopics,setCauseRefs,setReviewTopic,renderGoal,request,readQuestionTypes,renderQuality,paintItemJobs,updateApproval,resumeReview,confirmManual,openCause,reset,approvalReady,pendingManual,qualityLabel};
})(window);
