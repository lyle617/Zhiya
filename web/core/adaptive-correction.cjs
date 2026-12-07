const {randomUUID} = require('node:crypto');
const {objective, mathText, numberPair, equals} = require('./automatic-feedback.cjs');
const {onlineFormat, checkAnswer} = require('./practice-coaching.cjs');
const {confirmedTopicRefs} = require('./topic-refs.cjs');
const {normalizedStem} = require('../public/shared/knowledge-render.js');
const {lastSeenSelfStudyQuestions} = require('./self-study-history.cjs');
const taxonomy = require('./taxonomy.cjs');

const conflict = () => Object.assign(new Error('这道题已变化，请重新打开后订正'), {status:409});
const help = reason => ({stage:'parent',parentReason:reason});
const stemKey = text => objective(text)?.stem || normalizedStem(text).replace(/\s+/gu,'');

function advanceCorrection(post, row, input, {enabled, candidate}) {
  const old = row.childCorrection;
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  const action = input.action;
  const last = old?.lastAction;
  if (old && old.version === input.version + 1 && last?.action === action && last?.text === text) return false;
  if (['done','parent'].includes(old?.stage) || (old?.version || 0) !== input.version) throw conflict();
  const next = {...old,version:input.version+1,checked:false,updatedAt:new Date().toISOString(),lastAction:{action,text}};
  if (action === 'submit' && (!old?.stage || old.stage==='retry')) {
    if (!text || text.length > 1000) throw new Error('请写下这次的答案或想法，最多 1000 字');
    next.text = text;
    const expected = post.subject === '数学' && objective(row.questionText)?.answer;
    const given = numberPair(mathText(text));
    if (!expected || !equals(expected,numberPair(mathText(row.correctAnswer))) || !given) {
      Object.assign(next,help('请核对孩子的订正与原题要求。'));
    } else if (equals(expected,given)) {
      next.originalResult = 'correct';
      next.stage = enabled ? 'ready' : 'done';
    } else {
      next.originalResult = 'wrong';
      next.originalMistakes = (old?.originalMistakes || 0) + 1;
      if (next.originalMistakes >= 2) Object.assign(next,help('孩子两次订正仍有困难，请一起看原题。'));
      else next.stage = 'retry';
    }
  } else if (action === 'prepare-followup' && old?.stage === 'ready') {
    if (!enabled) next.stage = 'done';
    else if (!candidate) Object.assign(next,help('原题已订正，目前没有能确认合适的同知识点新题。'));
    else {
      const {prompt,choices,figure,hideChoiceText,topicId} = candidate;
      const format = onlineFormat(candidate);
      if (!format || !confirmedTopicRefs(row.topicRefs).some(ref=>ref.topicId===topicId)) throw conflict();
      const key = randomUUID();
      next.followUp = {key,prompt,choices,figure,hideChoiceText,topicId,format,
        source:candidate.questionId?'bank':'ai',questionId:candidate.questionId || null};
      post.followUpKeys ||= {};
      post.followUpKeys[key] = {answer:candidate.answer,questionType:candidate.questionType};
      next.stage = 'followup';
    }
  } else if (action === 'answer-followup' && old?.stage === 'followup') {
    if (!text || text.length > 100) throw new Error('请填写这道新题的答案，最多 100 字');
    const solution = post.followUpKeys?.[old.followUp.key];
    if (!solution) Object.assign(next,help('这道新题的核对资料缺失，请家长查看。'));
    else {
      const q = {...old.followUp,...solution};
      if (q.format === 'choice' && !q.choices.some(c=>c.key===text)) throw new Error('请选一个选项');
      const {result} = checkAnswer(q,text);
      next.followUpAttempts = [...(old.followUpAttempts || []),{text,result,at:next.updatedAt}];
      if (result === 'correct') next.stage = 'done';
      else if (next.followUpAttempts.length >= 2) Object.assign(next,help('孩子做同知识点的新题时还需要帮助。'));
    }
  } else throw conflict();
  next.checked = next.stage === 'done';
  row.childCorrection = next;
  return true;
}

function freshQuestions(reports, trainings, records) {
  const seen = lastSeenSelfStudyQuestions(records,taxonomy.selfStudyQuestions,taxonomy.version);
  const stems = new Set(), questionIds = new Set();
  function note(question) {
    if (question?.prompt) stems.add(stemKey(question.prompt));
    if (question?.questionId) questionIds.add(question.questionId);
  }
  for (const paper of reports) for (const row of paper.review || []) {
    note({prompt:row.questionText});
    note(row.childCorrection?.followUp);
  }
  for (const training of trainings) if (training.status==='approved') training.questions.forEach(note);
  for (const record of records) {
    for (const entry of record.history || []) note(entry);
    for (const entry of Object.values(record.items || {})) note(entry);
  }
  return question => !seen.get(question.questionId || question.id) && !questionIds.has(question.questionId || question.id) &&
    !stems.has(stemKey(question.prompt));
}

function selectBankFollowUp(topicId,fresh) {
  const bank = taxonomy.selfStudyQuestions.find(q=>q.topicId===topicId && onlineFormat(q) && fresh(q));
  return bank ? {...bank,questionId:bank.id} : null;
}

module.exports = {advanceCorrection,freshQuestions,selectBankFollowUp};
