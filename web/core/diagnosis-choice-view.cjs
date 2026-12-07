const { createHash } = require('node:crypto');
const { choiceLabel } = require('../public/shared/knowledge-render.js');

const optionReferences = [
  /(?:以上|上述|其余|其它|其他|下面|上面)(?:各项|选项|.{0,4}都(?:对|错|正确|不对|不正确|是|不是))/,
  /(?:前|后)(?:者|[一二三四两1234]+(?:项|个选项))|第[一二三四1234]+(?:项|个选项)/,
  /(?:选择|应选|故选|所以选|选项|选|只有)\s*[A-D](?![A-Z])|\b[A-D]\s*(?:项|选项|正确|错误|[.、，,]|都)/i
];

function shuffledChoices(record, question) {
  if (record.questionPoolVersion !== 'primary-audit-v1' || question.type !== 'choice') return null;
  return reorderableChoices(question, record.id, question.id);
}

function reorderableChoices(question, seed, itemId = '') {
  const choices = question.choices || [];
  if (!choicesCanMove(question)) return null;
  return choices.map(choice => ({
    choice,
    order: createHash('sha256').update([seed, itemId, choice.key].join('\0')).digest('hex')
  })).sort((left, right) => left.order.localeCompare(right.order)).map(entry => entry.choice);
}

function choicesCanMove(question) {
  const choices = question.choices || [];
  if (choices.length < 2 || !choices.every(choice =>
    (question.hideChoiceText ? choice.figure : choice.text || choice.figure) &&
    !/<text\b[^>]*>\s*[A-D]\s*</i.test(choice.figure || '')
  )) return false;

  const texts = [question.prompt, question.explanation, ...choices.map(choice => choice.text)];
  return !texts.some(value => optionReferences.some(pattern => pattern.test(String(value || '').normalize('NFKC'))));
}

function diagnosisReference(question, choices) {
  const index = choices?.findIndex(choice => choice.key === question.answer) ?? -1;
  const correct = choices?.[index];
  return {
    answer: correct ? correct.text || '见下图' : question.answer,
    explanation: question.explanation,
    ...(correct ? { answerChoiceLabel: choiceLabel({choices,hideChoiceKeys:true},index) } : {}),
    ...(correct?.figure ? { answerFigure: correct.figure } : {})
  };
}

function diagnosisChoiceResponse(text, choices) {
  const index = choices?.findIndex(choice => choice.key === text.trim().toUpperCase()) ?? -1;
  const selected = choices?.[index];
  return {
    text: selected ? selected.text || '见下图' : text,
    ...(selected ? { textChoiceLabel: choiceLabel({choices,hideChoiceKeys:true},index) } : {}),
    ...(selected?.figure ? { textFigure: selected.figure } : {})
  };
}

const keyOf = value => String(value ?? '').normalize('NFKC').trim().toUpperCase();

function canReorderPracticeChoices(question) {
  const keys = question.choices?.map(choice => choice.key);
  if (!keys || new Set(keys.map(keyOf)).size !== keys.length || keys.some(key => !/^[A-F]$/.test(keyOf(key))) ||
      !keys.some(key => keyOf(key) === keyOf(question.answer)) || !choicesCanMove(question)) return false;
  const references = /(?:以上|上述|以下|前面|后面)(?:都|皆|均|选项)|(?<![A-Z0-9])[A-F](?![A-Z0-9])/i;
  const figures = [question.figure, ...question.choices.map(choice => choice.figure)];
  return !figures.some(figure => /<text\b[^>]*>\s*[A-F]\s*</i.test(String(figure || '').normalize('NFKC'))) &&
    ![question.prompt, question.explanation, ...question.choices.map(choice => choice.text)]
      .some(value => references.test(String(value || '').normalize('NFKC')));
}

function reorderPracticeChoices(question, seed) {
  if (!canReorderPracticeChoices(question)) return question;
  const keys = question.choices.map(choice => choice.key);
  const order = reorderableChoices(question, seed, question.questionId ?? question.id);
  if (!order || order.every((choice, index) => choice.key === keys[index])) return question;
  const answerKey = value => keys[order.findIndex(choice => keyOf(choice.key) === keyOf(value))] ?? value;
  return { ...question, choices: order.map((choice, index) => ({ ...choice, key: keys[index] })),
    answer: answerKey(question.answer),
    ...(question.proposedAnswer === undefined ? {} : { proposedAnswer: answerKey(question.proposedAnswer) }) };
}

module.exports = { shuffledChoices, reorderPracticeChoices, canReorderPracticeChoices, diagnosisReference, diagnosisChoiceResponse };
