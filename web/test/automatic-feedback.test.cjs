const test = require('node:test');
const assert = require('node:assert/strict');
const {feedbackDecision,feedbackReport,objective} = require('../core/automatic-feedback.cjs');

function reading(questionText,studentAnswer,correctAnswer,result='正确') {
  return {questionNo:'1-一-1',clearOriginal:true,questionText,studentAnswer,correctAnswer,result,
    solutionSummary:'已核对原图',evidence:'照片中该题横线上的原笔迹清楚'};
}

test('exact arithmetic release across six grades and equivalent numeric representations',()=>{
  for (const row of [
    reading('9 + 6 = □','１５','15'),
    reading('16 − 9 =','8','7','错误'),
    reading('计算：19 × 12 =','228','228'),
    reading('0.1 + 0.2 =','0.30','3/10'),
    reading('$\\frac{1}{4}+\\frac{1}{2}=$','0.75','3/4'),
    reading('35% ÷ 7 =','5%','0.05')
  ]) {
    assert.equal(feedbackDecision(row,row,row,{page:1},false).status,'released',row.questionText);
  }
});

test('conditions, uncertain handwriting, conflicting checks and wrong verdicts keep a row private',()=>{
  const row=reading('9 + 6 =','15','15');
  const held=(first,blind=first,final=first,location={page:1},conflict=false)=>
    assert.equal(feedbackDecision(first,blind,final,location,conflict).status,'held',first.questionText);
  for(const stem of ['保留一位小数：9 + 6','画图计算 9 + 6','9厘米 + 6厘米','9 + 6 = 15',
    '9 + 6 = □ 米','2² + 6','4 ÷ 0','1/0 + 3','2\\frac{1}{2}+3','\\frac{1}{2}3+4','3+4 的一半']) {
    assert.equal(objective(stem),null,stem);
    held({...row,questionText:stem});
  }
  for(const blind of [null,{...row,evidence:''},{...row,clearOriginal:false},{...row,studentAnswer:'1.5'},
    {...row,questionText:'6 + 9 ='},{...row,result:'错误'},{...row,correctAnswer:'51'},{...row,calculation:'8+8=16'}]) held(row,blind);
  held({...row,clearOriginal:false});
  held({...row,solutionSummary:42});
  held({...row,questionNo:'第1题的参考答案15'});
  held({...row,correctAnswer:'15米'});
  held({...row,result:'错误'});
  held(row,row,row,{});
  held(row,row,row,{page:1},true);
  const secret = {...row,questionNo:'不可信题号含参考答案51',questionText:'备注中提及51',result:'待核对'};
  const decision = feedbackDecision(secret,null,secret,{page:1},false);
  const [safe] = feedbackReport({review:[secret], feedbackEvidence:{[secret.questionNo]:{decision}}},['page-001.png']);
  assert.equal(safe.feedbackDecision.pageFile,'page-001.png');
  assert.doesNotMatch(JSON.stringify(safe),/51|备注|清楚|已核对原图/);
});

test('printed ordinals and TeX blanks match a plain-text second reading without discarding a condition',()=>{
  for(const [number,printed,plain,answer] of [
    ['1-无-1','1. $5+3=$____','5 + 3 = □','8'],
    ['1-无大题-1','1. $1.25+2.5=$______','1.25 + 2.5 =','3.75'],
    ['1-1','$24\\times3=$____','24 × 3 =','72'],
    ['1-1','$25\\%+50\\%=\\underline{\\qquad}$','25% + 50% = □','75%']
  ]) {
    const row={...reading(printed,answer,answer),questionNo:number};
    assert.equal(feedbackDecision(row,{...row,questionText:plain},row,{page:1},false).status,'released');
  }
  assert.equal(objective('2. $5+3=$____','1-无-1'),null);
  assert.equal(objective('$25\\%+50\\%=\\underline{75\\%}$','1-1'),null);
});
