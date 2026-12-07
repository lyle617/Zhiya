const {createHash} = require('node:crypto');

// Only digit width, arithmetic glyphs and explicit math delimiters are interchangeable here.
// NFKC would also turn superscripts into digits (e.g. 2² into 22).
function mathText(value) {
  if (typeof value !== 'string' || value.length > 300) return '';
  return value.trim().replace(/[！-～]/gu, c => String.fromCharCode(c.charCodeAt(0)-0xfee0))
    .replace(/^\$([^$]+)\$$/u, '$1').replace(/−/gu, '-').replace(/\\times/gu,'×').replace(/\\div/gu,'÷')
    .replace(/(?<![\d.}])\\frac\{(\d{1,9})\}\{(\d{1,9})\}(?![\d.\\])/gu, '$1/$2').replace(/\\%/gu,'%').trim();
}

const literal = '-?\\d{1,9}(?:\\.\\d{1,6}|/\\d{1,9})?%?';
const expression = new RegExp('^(' + literal + ')\\s*([+×*÷-])\\s*(' + literal + ')\\s*(?:=\\s*(?:_+|□|\\(\\s*\\)|\\?)?)?$','u');
const scalar = new RegExp('^' + literal + '$','u');

function numberPair(value) {
  if (typeof value !== 'string' || !scalar.test(value)) return null;
  const percent = value.endsWith('%');
  const [a,b] = value.replace(/%$/u,'').split('/');
  const places = a.split('.')[1]?.length || 0;
  const denominator = BigInt(b || 1) * 10n**BigInt(places) * (percent ? 100n : 1n);
  return denominator ? [BigInt(a.replace('.','')),denominator] : null;
}

function objective(stem,questionNo) {
  let text = mathText(stem);
  const ordinal = /^(\d{1,3})[.、]\s+(?=\$|\d)/u.exec(text);
  if (ordinal && ordinal[1] === questionNo?.match(/(?:^|[-–—])(\d+)$/u)?.[1]) text = text.slice(ordinal[0].length);
  text = text.replace(/^\$([^$]+)\$\s*(_+|□)$/u,'$1$2')
    .replace(/\\underline\{\s*(?:\\qquad|\\quad|\\hspace\{1em\})\s*\}/gu,'□')
    .replace(/^(?:直接写出得数|口算|计算)\s*[:。]\s*/u,'');
  const match = expression.exec(mathText(text));
  if (!match) return null;
  const [,left,op,right] = match;
  const a = numberPair(left), b = numberPair(right);
  if (!a || !b) return null;
  let answer;
  switch (op) {
    case '+': answer = [a[0]*b[1]+b[0]*a[1],a[1]*b[1]]; break;
    case '-': answer = [a[0]*b[1]-b[0]*a[1],a[1]*b[1]]; break;
    case '÷': if (!b[0]) return null;
      answer = [a[0]*b[1],a[1]*b[0]]; break;
    default: answer = [a[0]*b[0],a[1]*b[1]];
  }
  return {stem:left+(op==='*'?'×':op)+right,answer};
}

function equals(a,b) { return Boolean(a && b && a[0]*b[1]===a[1]*b[0]); }

const feedbackInstructions = '另请逐题返回 clearOriginal（布尔值）。只有能唯一定位题目、看清全部共同指令和学生原笔迹、确认只要求一个数值且不要求过程、特定单位、精度或表示形式，才填 true。questionText 完整照录印刷条件，可将供填写的空格写作 □，手写数值另填。纯口算直接照录数字和运算符，不加解释、序号或自己推导的等式。这类数值题的 questionText 用普通文本照录原数和运算符，末尾写 = □。题目只印小题号时，questionNo 写成 页码-小题号。studentAnswer 只填读到的笔迹，不猜测；如能定位，给出整页千分比 box。';

const positionLabel = /^[\d一二三四五六七八九十百（）()、.\-/–—]{1,24}$/u;

function isPositionLabel(value) {
  return typeof value === 'string' && value.length <= 24 && positionLabel.test(value.replace(/([-–—])无(?:大题)?(?=[-–—])/gu,'$1'));
}

function firstCheck(first) {
  if (!isPositionLabel(first.questionNo)) return '未能确认这道题的卷面位置。';
  if (!objective(first.questionText,first.questionNo)) return '题面含有当前无法独立验算的条件，请家长核对。';
  if (first.clearOriginal !== true || !['正确','错误'].includes(first.result) || typeof first.solutionSummary !== 'string' || !first.solutionSummary.trim() ||
      !numberPair(mathText(first.studentAnswer)) || !numberPair(mathText(first.correctAnswer))) return '原笔迹、题面要求或判定依据尚未确认。';
  return '';
}

function feedbackDecision(first, blind, final, location, conflict) {
  const {page,box} = location;
  const base = {source:'automatic',rule:'primary-arithmetic-v1',...(page?{page}:{}),...(box?{box}:{})};
  const held = reason => ({...base,status:'held',reason});
  const reason = firstCheck(first);
  if (reason) return held(reason);
  if (!page || conflict) return held('题目位置或先前两次核对的依据有出入。');
  if (blind?.clearOriginal !== true || typeof blind.evidence !== 'string' || !blind.evidence.trim()) return held('独立核验未能确认题目和原笔迹。');
  const calc = objective(first.questionText,first.questionNo);
  if (objective(blind.questionText,blind.questionNo)?.stem !== calc.stem || objective(final.questionText,final.questionNo)?.stem !== calc.stem ||
      mathText(first.studentAnswer) !== mathText(blind.studentAnswer) || mathText(first.studentAnswer) !== mathText(final.studentAnswer))
    return held('两次读到的题干或学生原笔迹不一致。');
  const expected = calc.answer;
  const result = equals(numberPair(mathText(first.studentAnswer)),expected) ? '正确' : '错误';
  for (const row of [first,blind]) {
    if (!row.calculation) continue;
    const parts = mathText(row.calculation).split('=');
    if (parts.length !== 2 || !equals(objective(parts[0])?.answer,expected) ||
        !equals(numberPair(parts[1].trim()),expected)) return held('记录的验算与题目不一致。');
  }
  if (![first,blind,final].every(row => row.result===result && equals(numberPair(mathText(row.correctAnswer)),expected)))
    return held('独立判定、参考答案与程序验算未达成一致。');
  return {...base,status:'released',reason:'两次独立读图的题干、原笔迹和判定一致，程序已按题面验算。'};
}

function heldQuestion(questionNo, feedbackDecision) {
  return {questionNo,result:'待核对',studentAnswer:'',correctAnswer:'',solutionSummary:'',errorType:'其他',
    knowledgePoints:[],topicRefs:[],mastered:false,feedbackDecision};
}

function feedbackReport(draft,pageOrder = []) {
  return draft.review.map(({questionNo,...question},index) => {
    const evidence = Object.hasOwn(draft.feedbackEvidence,questionNo) && draft.feedbackEvidence[questionNo];
    if (!evidence?.decision) throw new Error('批阅缺少逐题核验依据');
    const decision = {...evidence.decision,sourceIndex:index,initialStatus:evidence.decision.status,
      initialResult:evidence.decision.status==='released'?question.result:'待核对'};
    if (decision.page && pageOrder[decision.page-1]) decision.pageFile = pageOrder[decision.page-1];
    // A model occasionally puts a stem or notes in this label. Only a position belongs on a held card.
    const publicNo = isPositionLabel(questionNo) ? questionNo : '原题位'+(index+1);
    if (decision.status!=='released') return heldQuestion(publicNo,decision);
    const stem = objective(question.questionText,questionNo).stem;
    return {...question,questionNo:publicNo,questionText:stem+' =',knowledgePoints:[],solutionSummary:stem+' = '+mathText(question.correctAnswer),feedbackDecision:decision};
  });
}

function photoFingerprint(post) {
  return createHash('sha256').update(JSON.stringify([post.studentId,post.subject,post.linkedPostId,post.trainingId,post.pageOrder])).digest('hex');
}

module.exports = {feedbackInstructions,objective,mathText,numberPair,equals,isPositionLabel,firstCheck,feedbackDecision,feedbackReport,heldQuestion,photoFingerprint};
