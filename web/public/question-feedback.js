(function (root) {
  'use strict';
  const el = id => document.getElementById(id);
  const esc = value => root.KnowledgeRender.escape(String(value ?? ''));
  const parent = () => document.documentElement.dataset.lanRole === 'parent';
  const fields = {questionText:'feedbackStem',studentAnswer:'feedbackAnswer',correctAnswer:'feedbackReference',
    result:'feedbackResult',errorType:'feedbackError',solutionSummary:'feedbackSolution'};
  let config, current, generation = 0;

  function button(answer, index, label) {
    const row = answer.review[index];
    return '<button type="button" class="btn" data-feedback-question="' + esc(answer.id) + '" data-index="' + index +
      '" data-number="' + esc(row.questionNo) + '" data-revision="' + esc(answer.reviewRevision) + '">' + esc(label) + '</button>';
  }
  function reportButton(answer, index) {
    const row = answer.review[index];
    const held = row.result === '待核对';
    const label = parent() ? (held ? '核对这题' : '查看或改判这题') : (held ? '查看进度 / 补拍' : '这题我有疑问');
    return button(answer,index,label);
  }
  function renderTasks(answers) {
    const queue = [];
    for (const answer of answers) {
      if (answer.reviewStatus !== 'confirmed') continue;
      answer.review?.forEach((row,index) => {
        const escalate = row.childCorrection?.stage === 'parent';
        if (parent() ? row.result !== '待核对' && !escalate : row.feedbackIssue?.status !== 'retake_requested') return;
        const reason = escalate ? row.childCorrection.parentReason || '请家长一起看订正' : row.feedbackDecision?.reason || '请家长核对原题';
        queue.push('<div class="todo-row"><div><strong>' + esc(answer.title) + ' · 第 ' + esc(row.questionNo) + ' 题</strong><p class="muted">' +
          esc(reason) + '</p></div>' + button(answer,index,parent() ? '核对这题' : '补拍这题') + '</div>');
      });
    }
    el('homeFeedbackQuestions').innerHTML = parent() ? queue.join('') : '';
    el('childFeedbackTasks').innerHTML = parent() ? '' : queue.join('');
    return queue.length;
  }
  function fill(row) {
    for (const [field,id] of Object.entries(fields)) el(id).value = row[field] || (field === 'errorType' ? '其他' : '');
  }
  function reading(label, row) {
    return label + '：' + (row ? [row.questionText, row.studentAnswer && '原笔迹 ' + row.studentAnswer,
      row.correctAnswer && '参考答案 ' + row.correctAnswer,row.result,row.evidence || row.solutionSummary].filter(Boolean).join(' · ') : '无可核实的独立记录');
  }
  async function open(trigger) {
    const token = ++generation;
    const {feedbackQuestion:id,index,number,revision} = trigger.dataset;
    try {
      const answer = await config.desktop.getAnswer(id);
      if (token !== generation || answer.studentId !== config.studentId()) return;
      const row = answer.review?.[index];
      if (!row || row.questionNo !== number || answer.reviewStatus !== 'confirmed' || answer.reviewRevision !== Number(revision)) {
        await config.refresh(answer);
        throw new Error('报告已更新，请重新选择这道题。');
      }
      const target = {questionIndex:Number(index),questionNo:number,reviewRevision:Number(revision)};
      const detail = parent() ? await config.desktop.feedbackDetail(id,target) : null;
      if (token !== generation || answer.studentId !== config.studentId()) return;
      current = {answer,row,target};
      const held = row.result === '待核对';
      el('feedbackTitle').textContent = answer.title + ' · 第 ' + number + ' 题';
      el('feedbackReason').textContent = row.result + (row.feedbackDecision?.reason ? ' · ' + row.feedbackDecision.reason : '');
      el('feedbackNote').textContent = row.feedbackIssue?.note ? '孩子留言：' + row.feedbackIssue.note : '';
      el('feedbackNote').hidden = !el('feedbackNote').textContent;
      el('feedbackViewPhoto').hidden = !row.feedbackIssue?.photo;
      el('feedbackParent').hidden = !parent();
      el('feedbackChild').hidden = parent();
      el('feedbackDisputeFields').hidden = held;
      el('feedbackRetakeFields').hidden = !held;
      el('feedbackRetract').hidden = held;
      el('feedbackRequest').hidden = row.feedbackIssue?.status === 'retake_requested';
      const correction = row.childCorrection;
      el('feedbackAcknowledge').hidden = correction?.stage !== 'parent';
      el('feedbackCorrection').hidden = correction?.stage !== 'parent';
      el('feedbackCorrection').textContent = correction?.stage === 'parent' ? [correction.parentReason,'孩子的订正：' + (correction.text || '未填写')].filter(Boolean).join(' · ') : '';
      el('feedbackChildNote').value = '';
      el('feedbackPhoto').value = '';
      el('feedbackEvidence').hidden = !detail?.evidence;
      el('feedbackEvidence').open = false;
      el('feedbackFirst').textContent = reading('首次读图',detail?.evidence?.firstRead);
      el('feedbackBlind').textContent = reading('独立核验',detail?.evidence?.blindRead);
      fill(detail?.previous || row);
      if (held) el('feedbackResult').value = '';
      el('feedbackStatus').textContent = held && parent() ? '请对照作答原页和补拍照片后确认。' : '';
      setBusy(false);
      el('feedbackDialog').showModal();
    } catch (error) { if (token === generation) config.toast(error.message); }
  }
  function setBusy(value) {
    const dialog = el('feedbackDialog');
    dialog.setAttribute('aria-busy',String(value));
    dialog.querySelectorAll('input,textarea,select,button:not([data-action="close-dialog"])').forEach(control => { control.disabled = value; });
  }
  async function perform(action) {
    const view = current;
    if (!view || el('feedbackDialog').getAttribute('aria-busy') === 'true') return;
    const {answer,row,target} = view;
    try {
      setBusy(true);
      if (action === 'reread') {
        el('feedbackStatus').textContent = 'AI 正在核对这道题的照片…';
        const suggestion = await config.desktop.rereadQuestion(answer.id,target);
        if (view !== current) return;
        if (suggestion.result === '待核对') {
          el('feedbackResult').value = '';
          el('feedbackStatus').textContent = 'AI 仍无法确定。请核对原页或请孩子补拍。';
        } else {
          fill(suggestion);
          el('feedbackStatus').textContent = '已填入 AI 的建议，请对照照片再确认。';
        }
        return;
      }
      const input = {...target,action};
      if (action === 'resolve') for (const [field,id] of Object.entries(fields)) input[field] = el(id).value;
      if (action === 'dispute') input.note = el('feedbackChildNote').value;
      if (action === 'acknowledge') input.correctionVersion = row.childCorrection?.version;
      if (action === 'retake') {
        const file = el('feedbackPhoto').files[0];
        if (!file) throw new Error('请先选这道题的照片。');
        el('feedbackStatus').textContent = '正在处理补拍照片…';
        input.image = await config.photo(file);
        if (view !== current) return;
      }
      el('feedbackStatus').textContent = '正在保存…';
      const saved = await config.desktop.updateFeedbackQuestion(answer.id,input);
      if (view === current) {
        el('feedbackDialog').close();
        config.toast(({resolve:'这道题的判定已更新',retract:'已撤回这题的判定',dispute:'家长会看到这道题和你的留言',
          'request-retake':'已请孩子补拍这道题',retake:'补拍已交给家长核对',acknowledge:'已记录家长核对订正'})[action]);
      }
      await config.refresh(saved);
    } catch (error) {
      if (view === current) el('feedbackStatus').textContent = action === 'reread' ? '请家长直接核对原图。' + error.message : error.message;
    } finally { if (view === current) setBusy(false); }
  }
  function preview(photo) {
    if (!current) return;
    const {answer,row} = current;
    const file = photo ? row.feedbackIssue?.photo?.file : row.feedbackDecision?.pageFile;
    const pages = config.answerPageItems(answer);
    if (file) {
      config.preview([{src:config.desktop.mediaUrl(answer.id,file),label:answer.title + ' · 第 ' + row.questionNo + ' 题' + (photo ? '补拍' : '原页')}],0);
    } else if (pages.length) {
      const page = Number(row.feedbackDecision?.page || String(row.questionNo).match(/^(\d+)[-–—]/)?.[1]);
      config.preview(pages,page >= 1 && page <= pages.length ? page - 1 : 0);
    }
  }
  function mount(options) {
    config = options;
    document.addEventListener('click', event => {
      const trigger = event.target.closest('[data-feedback-question]');
      if (trigger) void open(trigger);
    });
    el('feedbackOriginal').onclick = () => preview(false);
    el('feedbackViewPhoto').onclick = () => preview(true);
    el('feedbackForm').onsubmit = event => { event.preventDefault(); void perform('resolve'); };
    for (const [id,action] of Object.entries({feedbackReread:'reread',feedbackRetract:'retract',feedbackDispute:'dispute',
      feedbackSendPhoto:'retake',feedbackRequest:'request-retake',feedbackAcknowledge:'acknowledge'})) {
      el(id).onclick = () => perform(action);
    }
    el('feedbackDialog').addEventListener('close', () => { current = null; generation++; });
  }
  root.QuestionFeedback = {mount,renderTasks,reportButton};
})(window);
