const labels = Object.freeze({
  choice: '选择题',
  fill: '填空题',
  judgment: '判断题',
  calculation: '计算题',
  application: '应用题',
  open: '操作与简答题'
});

function validQuestionType(value) {
  return typeof value === 'string' && Object.hasOwn(labels, value);
}

function identifyQuestionType(question) {
  if (validQuestionType(question.questionType)) return question.questionType;
  if (question.choices?.length || question.type === 'choice') return 'choice';
  const stem = String(question.questionText || question.prompt || '').normalize('NFKC');
  if (/^(?:请)?判断\s*:|[对错]的[打画]|(?:对|正确)[或\/](?:错|错误)|(?:是否|是不是)正确[?。]?$/u.test(stem)) return 'judgment';
  if (/^(?:请)?(?:口算|笔算|竖式计算|脱式计算|简便计算|直接写得数|计算[:：])|^\s*[\d(][\d().\s+\-×÷*/]*[+\-×÷*/][\d().\s]+\s*=/u.test(stem)) return 'calculation';
  if (/^(?:应用题|解决问题)[:：]|有(?:\s*\d+\s*[个只本盒支辆袋人块张棵朵条颗]|一些).*(?:还剩|一共|还要|多|少|每|多少|几)/u.test(stem)) return 'application';
  if (/[_□]|\(\s+\)|填空|填一填|填上/u.test(stem)) return 'fill';
  if (question.type === 'self' || /^(?:请)?(?:画出|画一画|量一量|动手|折一折|摆一摆|说明|解释|写出理由)/u.test(stem)) return 'open';
  if (/^(?:数一数|从[左右]数)|第几个|(?:哪个|哪一个)数/u.test(stem)) return 'fill';
  return undefined;
}

module.exports = { labels, validQuestionType, identifyQuestionType };
