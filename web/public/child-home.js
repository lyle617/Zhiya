(function (root) {
  'use strict';
  const el = id => document.getElementById(id);
  const E = value => root.KnowledgeRender.escape(value ?? '');
  const needsCorrection = question => ['错误', '部分正确', '未作答'].includes(question.result);
  const unfinished = question => needsCorrection(question) && !question.mastered && !question.childCorrection?.checked && question.childCorrection?.stage !== 'parent';
  const firstUnfinished = answer => answer.reviewStatus === 'confirmed' ? (answer.review || []).findIndex(unfinished) : -1;
  const statusLabels = {submitted:'已收到，等家长批阅', processing:'AI 正在批阅', awaiting_parent:'等家长核对', needs_parent:'已收到，请家长查看批阅状态'};
  let options, current, openToken = 0, nextAction;

  function status(answer) {
    if (answer.reviewStatus !== 'confirmed') return statusLabels[answer.childReviewState] || (answer.reviewStatus === 'draft' ? '等家长核对' : statusLabels.submitted);
    const rows = answer.review || [];
    const count = rows.filter(unfinished).length;
    if (count) return count + ' 道题可以订正';
    if (rows.some(q => q.childCorrection?.stage === 'parent')) return '订正已送给家长';
    if (rows.some(q => q.result === '待核对')) return '还有题目等家长核对';
    if (rows.some(needsCorrection)) return '订正已核对';
    return rows.length ? '这份作业已完成' : '家长已确认';
  }

  function paperRow(answer) {
    const action = answer.reviewStatus === 'confirmed' ? 'open-answer-report' : 'open-answer-review';
    return '<li><button class="btn ghost" type="button" data-action="' + action + '" data-id="' + E(answer.id) + '">' +
      E(answer.title) + '</button><span>' + E(status(answer)) + '</span></li>';
  }

  function render(answers, training, growth, detail) {
    if (document.documentElement.dataset.lanRole !== 'child') return;
    const latest = answers[0];
    el('homeChildPapers').hidden = !latest;
    el('childRecentPapers').innerHTML = answers.slice(0,3).map(paperRow).join('');
    el('childOlderPapers').hidden = answers.length <= 3;
    el('childPaperHistory').innerHTML = answers.slice(3).map(paperRow).join('');
    if (detail) el('childSubmissionStatus').textContent = status(answers.find(a => a.id === detail.id) || detail);
    el('homeChildLead').textContent = latest && latest.reviewStatus !== 'confirmed' ? latest.title + ' · ' + status(latest) : '';
    el('homeChildLead').hidden = !el('homeChildLead').textContent;
    const correction = answers.find(answer => firstUnfinished(answer) >= 0);
    const active = growth?.currentSelfStudy;
    const due = growth?.nextSelfStudyReview;
    const assigned = el('homeChildPractice');
    const primary = el('homeChildNext');
    let title, label;
    if (correction) {
      const index = firstUnfinished(correction);
      title = correction.title + ' · 第 ' + correction.review[index].questionNo + ' 题';
      label = correction.review[index].childCorrection?.stage === 'followup' ? '接着做新题' : correction.review[index].childCorrection ? '接着核对' : '改这道题';
      nextAction = () => openCorrection(correction.id, index, correction.reviewRevision);
    } else if (active) {
      title = active.name; label = '接着做';
      nextAction = () => root.KnowledgeWorkspace.resumeSelfStudy(active.id);
    } else if (training?.progress?.status === 'in_progress') {
      title = training.topic + ' · ' + training.questions.length + ' 题';
      nextAction = null;
    } else if (due) {
      title = due.name; label = '复习一道新题';
      nextAction = () => root.KnowledgeWorkspace.selfStudy(due.topicId);
    } else if (training) {
      title = training.topic + ' · ' + training.questions.length + ' 题';
      nextAction = null;
    } else {
      title = '选个知识点，做一道题'; label = '自己练一练';
      nextAction = () => root.KnowledgeWorkspace.selfStudy();
    }
    el('homeChildPracticeSummary').textContent = title;
    primary.hidden = !nextAction;
    primary.textContent = label || '';
    assigned.hidden = !training;
    assigned.classList.toggle('primary', !nextAction);
    if (training && nextAction) assigned.textContent = '打开短练：' + training.topic;
    el('homeSelfStudy').hidden = label === '自己练一练';
  }

  function reportAction(answer, index) {
    const question = answer.review[index];
    if (!needsCorrection(question)) return '';
    const correction = question.childCorrection;
    if (document.documentElement.dataset.lanRole !== 'child') {
      if (correction?.stage) {
        const q = correction.followUp;
        const attempts = (correction.followUpAttempts || []).map(a=>E(a.text) + '（' + (a.result === 'correct'?'对':'再试一次') + '）');
        const history = q ? '<details><summary>同知识点追练</summary>' + root.KnowledgeRender.questionHtml(q) + (attempts.length?'<p>孩子的答案：'+attempts.join('、')+'</p>':'') + '</details>' : '';
        return '<p>孩子的订正：' + E(correction.text) + ' · ' + E(correction.parentReason || ({retry:'还在尝试',ready:'原题已改对',followup:'正在追练',done:'已完成'})[correction.stage]) + '</p>' + history;
      }
      return correction ? '<p>孩子的订正：' + E(correction.text) + (correction.checked ? '（已对照核对）' : '（已写，待核对）') + '</p>' : '';
    }
    return '<button class="btn small-btn" type="button" data-paper-correction="' + E(answer.id) + '" data-index="' + index + '" data-revision="' + E(answer.reviewRevision) + '">' +
      (correction?.stage === 'parent' ? '查看已交给家长的订正' : correction?.checked ? '查看我的订正' : correction ? '核对我的订正' : '我来订正') + '</button>';
  }
  function paintDialog() {
    const {answer, index} = current, question = answer.review[index], correction = question.childCorrection;
    el('correctionTitle').textContent = answer.title + ' · 第 ' + question.questionNo + ' 题';
    el('correctionStem').textContent = question.questionText || '打开作答照片，找到这道题。';
    el('correctionOriginal').textContent = question.studentAnswer ? '我原来写的是：' + question.studentAnswer : '';
    el('correctionText').value = correction?.text || '';
    el('correctionCompare').hidden = !correction;
    el('correctionInput').hidden = Boolean(correction?.checked);
    el('correctionSaved').textContent = correction ? '我的订正：' + correction.text : '';
    el('correctionReference').textContent = question.correctAnswer ? (question.feedbackDecision?.source === 'automatic' ? '这题的参考答案：' : '家长确认的参考答案：') + question.correctAnswer : '请结合原题和家长一起核对。';
    el('correctionSolution').textContent = question.solutionSummary || '';
    el('correctionFinish').hidden = !correction || correction.checked;
    el('correctionNext').hidden = !correction?.checked;
    el('correctionMessage').textContent = correction?.checked ? '这道订正已核对。' : correction ? '对照看看，哪一步和你原来想的不一样？' : '';
    const stage = correction?.stage, q = correction?.followUp;
    el('correctionFollow').hidden = stage !== 'followup';
    el('correctionPrepare').hidden = stage !== 'ready';
    el('correctionSubmit').textContent = '提交我的订正';
    if (stage) {
      el('correctionCompare').hidden = true;
      el('correctionFinish').hidden = true;
      el('correctionInput').hidden = stage !== 'retry';
      el('correctionNext').hidden = !['done','parent'].includes(stage);
      const messages = {retry:'再检查一次运算符号和得数，写下你改好的答案。',ready:'原题改对了，可以再试一道。',followup:correction.followUpAttempts?.length?'再看看题目，试一次。':'原题改对了，试试这道新题。',done:correction.followUpAttempts?.at(-1)?.result==='correct'?'新题答对了，这道订正已完成。':'这道订正已完成。',parent:'你的答案已保存，请家长一起看看。'};
      el('correctionMessage').textContent = messages[stage];
    }
    if (stage === 'followup' && q) {
      el('correctionFollowStem').innerHTML = root.KnowledgeRender.questionHtml({...q,choices:undefined});
      const choices = q.format === 'judgment' ? [{key:'对',text:'对'},{key:'错',text:'错'}] : q.choices || [];
      el('correctionFollowChoices').innerHTML = choices.map((choice,index)=>'<button type="button" class="btn" data-follow-choice="'+E(choice.key)+'">'+(q.format==='judgment'?E(choice.text):root.KnowledgeRender.choiceHtml(choice,q,index))+'</button>').join('');
      el('correctionFollowNumber').hidden = choices.length > 0;
      el('correctionFollowAnswer').value = '';
    }
    options.math(el('childCorrectionDialog'));
  }
  async function openCorrection(id, index, reviewRevision) {
    const token = ++openToken;
    try {
      const answer = await options.desktop.getAnswer(id);
      if (token !== openToken || answer.studentId !== options.studentId()) return;
      if (answer.reviewStatus !== 'confirmed' || answer.reviewRevision !== reviewRevision || !answer.review[index] || !needsCorrection(answer.review[index])) {
        await options.refresh(answer);
        throw new Error('这道题的批阅已更新，请重新查看报告。');
      }
      current = {answer, index};
      paintDialog();
      if (!el('childCorrectionDialog').open) el('childCorrectionDialog').showModal();
      if (!answer.review[index].childCorrection) el('correctionText').focus();
    } catch (error) { options.toast(error.message); }
  }
  async function submit(action, response) {
    if (!current) return;
    const {answer, index} = current, question = answer.review[index];
    const form = el('childCorrectionDialog');
    if (form.getAttribute('aria-busy') === 'true') return;
    const text = action === 'prepare-followup' ? '' : action === 'answer-followup' ? (response ?? el('correctionFollowAnswer').value).trim() : el('correctionText').value.trim();
    if (action === 'answer-followup' && !text) { el('correctionMessage').textContent = '先写下你的答案。'; el('correctionFollowAnswer').focus(); return; }
    if (action === 'submit' && !text) { el('correctionText').focus(); return; }
    if (action === 'finish' && text !== question.childCorrection?.text) {
      el('correctionMessage').textContent = '请先保存刚修改的订正，再核对。';
      return;
    }
    const token = openToken;
    form.setAttribute('aria-busy','true');
    try {
      if (action === 'prepare-followup') el('correctionMessage').textContent = '正在为你选一道新题…';
      let saved = await options.desktop.correctPaperQuestion(answer.id, {questionIndex:index,questionNo:question.questionNo,
        reviewRevision:answer.reviewRevision,version:question.childCorrection?.version || 0,action,text});
      if (token === openToken && form.open) { current = {answer:saved,index}; paintDialog(); }
      if (action === 'submit' && saved.review[index].childCorrection?.stage === 'ready' && token === openToken && form.open) {
        el('correctionMessage').textContent = '原题改对了，正在选一道新题…';
        saved = await options.desktop.correctPaperQuestion(answer.id,{questionIndex:index,questionNo:question.questionNo,reviewRevision:saved.reviewRevision,version:saved.review[index].childCorrection.version,action:'prepare-followup',text:''});
        if (token === openToken && form.open) {current = {answer:saved,index}; paintDialog();}
      }
      await options.refresh(saved);
    } catch (error) {
      if (token === openToken) el('correctionMessage').textContent = error.message;
    } finally { form.removeAttribute('aria-busy'); }
  }

  function mount(config) {
    options = config;
    el('homeChildNext').onclick = () => nextAction?.();
    el('correctionSubmit').onclick = () => submit('submit');
    el('correctionPrepare').onclick = () => submit('prepare-followup');
    el('correctionFollowSubmit').onclick = () => submit('answer-followup');
    el('correctionFollowChoices').onclick = event => {
      const choice=event.target.closest('[data-follow-choice]');
      if (choice) void submit('answer-followup',choice.dataset.followChoice);
    };
    el('correctionFinish').onclick = () => submit('finish');
    el('correctionPhoto').onclick = () => {if (current) options.preview(current.answer, current.answer.review[current.index].questionNo);};
    el('correctionNext').onclick = () => {
      const index = current ? firstUnfinished(current.answer) : -1;
      if (index >= 0) return openCorrection(current.answer.id,index,current.answer.reviewRevision);
      el('childCorrectionDialog').close(); options.home();
    };
    el('childCorrectionDialog').addEventListener('close', () => { openToken++; current = null; });
    document.addEventListener('click', event => {
      const retry = event.target.closest('[data-paper-correction]');
      if (retry) void openCorrection(retry.dataset.paperCorrection, Number(retry.dataset.index), Number(retry.dataset.revision));
      const study = event.target.closest('[data-child-study]');
      if (study) void root.KnowledgeWorkspace.selfStudy(study.dataset.childStudy === 'paper' ? options.paperTopic() : undefined);
    });
  }
  root.ChildHome = {mount, render, status, reportAction, needsCorrection};
})(window);
