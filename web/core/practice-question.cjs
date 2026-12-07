const taxonomy = require('./taxonomy.cjs');
const { safeSvg } = require('../public/shared/knowledge-render.js');
const clean = (value, limit) => String(value ?? '').trim().slice(0, limit);
const canonical = new Map(taxonomy.questions.map(question => [question.id, question]));

function normalizePracticeQuestion(input, index = 0) {
  const prompt = clean(input?.prompt, 4000), answer = clean(input?.answer, 4000);
  if (!prompt || !answer) throw new Error('第 ' + (index + 1) + ' 道练习题内容不完整');
  const result = { prompt, answer };
  if (input.questionId) {
    const original = canonical.get(input.questionId);
    if (!original || original.topicId !== input.topicId) throw new Error('题目来源或数学知识点无效');
    if (input.sourceVersion !== taxonomy.version) throw new Error('题库版本不兼容');
    Object.assign(result, { questionId: original.id, topicId: original.topicId, sourceVersion: taxonomy.version,
      difficulty: original.difficulty, type: original.type, original: JSON.parse(JSON.stringify(original)) });
    const topic=taxonomy.getTopic(original.topicId);
    Object.assign(result,{topicName:topic.name,topicGrade:topic.grade,topicSemester:topic.semester,selectionReason:clean(input.selectionReason,400)});
    if (Array.isArray(input.choices)) result.choices = input.choices.slice(0, 6).map(choice => ({ key: clean(choice.key, 4), text: clean(choice.text, 2000), ...(choice.figure ? { figure: safeSvg(choice.figure) } : {}) }));
    if (input.figure) result.figure = safeSvg(input.figure);
    if (input.hideChoiceText) result.hideChoiceText = true;
    result.explanation = clean(input.explanation, 4000);
    result.modified = ['prompt','answer','figure','choices','explanation','hideChoiceText'].some(key => JSON.stringify(result[key] ?? null) !== JSON.stringify(original[key] ?? null));
  }
  return result;
}
module.exports = { normalizePracticeQuestion };

function normalizeCheckedQuestion(input,index=0) {
  const result=normalizePracticeQuestion(input,index);
  if (Buffer.byteLength(JSON.stringify(input)) > 40000) throw new Error('题目内容过大');
  for (const key of ['itemId','topicId','sourceVersion','criterionIndexes','purpose','proposedAnswer','mathSpec','answerFormat','questionType','origin','topicName','topicGrade','topicSemester']) {
    if(input[key]!==undefined) result[key]=structuredClone(input[key]);
  }
  if(!result.itemId||!Array.isArray(result.criterionIndexes))throw new Error('题目检查引用无效');
  if(!input.questionId&&input.choices)result.choices=require('./practice-checks.cjs').normalizeChoices(input.choices,result.answer);
  if(input.figure){result.figure=safeSvg(input.figure);if(!result.figure)throw new Error('配图格式无效');}
  if(input.explanation!==undefined)result.explanation=clean(input.explanation,4000);
  return result;
}
module.exports.normalizeCheckedQuestion=normalizeCheckedQuestion;
