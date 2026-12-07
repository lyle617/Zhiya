const {randomUUID}=require('node:crypto');
const {hash}=require('./practice-context.cjs');
const {escape,safeSvg}=require('../public/shared/knowledge-render.js');
const {validQuestionType,labels:questionTypeLabels}=require('./practice-question-types.cjs');
const RULE_VERSION='5';
const CHAIN_OPERATION={add_chain:'+',subtract_chain:'-'};
function invalid(message){throw Object.assign(new Error(message),{status:422});}
function integer(n){if(!Number.isSafeInteger(n)||Math.abs(n)>1000000)invalid('数学结构必须使用有限整数');return n;}
function normalizeSpec(s){
 if(!s||typeof s!=='object')return null;
 if(s.representation!==undefined&&!['visual','symbolic'].includes(s.representation))invalid('题目形式无效');
 const representation=s.representation?{representation:s.representation}:{};
 if(['count','ordinal'].includes(s.kind)){
  if(!Array.isArray(s.objects)||!s.objects.length||s.objects.length>10||s.objects.some(x=>typeof x!=='string'||!/^[-\w]{1,32}$/.test(x))||new Set(s.objects).size!==s.objects.length)invalid('对象列表无效');
  if(s.kind==='ordinal'&&(!s.objects.includes(s.target)||!['left','right'].includes(s.direction)))invalid('位置对象或方向无效');
  const layout=['row','grid','scattered'].includes(s.layout)?s.layout:undefined;
  const shape=['circle','square','triangle'].includes(s.shape)?s.shape:undefined;
  return {kind:s.kind,objects:[...s.objects],...(s.kind==='ordinal'?{target:s.target,direction:s.direction}:{}),...(s.kind==='count'&&layout?{layout}:{}),...(s.kind==='count'&&shape?{shape}:{}),...representation};
 }
 if(s.kind==='neighbor'){
  if(!['before','after'].includes(s.direction))invalid('前后方向无效');return {kind:s.kind,value:integer(s.value),direction:s.direction,...representation};
 }
 if(['add','add_sub'].includes(s.kind)||Object.hasOwn(CHAIN_OPERATION,s.kind)){
  if(!Array.isArray(s.steps)||!s.steps.length||s.steps.length>3||s.steps.some(x=>!x||!['+','-'].includes(x.op)))invalid('加减运算结构无效');
  return {kind:s.kind,initial:integer(s.initial),steps:s.steps.map(x=>({op:x.op,value:integer(x.value)})),...representation};
 }
 return null;
}
function facts(s){
 if(s.kind==='count')return {answer:s.objects.length,values:[s.objects.length]};
 if(s.kind==='neighbor'){const answer=s.value+(s.direction==='after'?1:-1);return {answer,values:[s.value,answer]};}
 if(s.kind==='ordinal'){const index=s.objects.indexOf(s.target);return {answer:s.direction==='left'?index+1:s.objects.length-index,values:[s.objects.length,index+1]};}
 let value=s.initial;const values=[value];for(const step of s.steps){values.push(step.value);value+=step.op==='+'?step.value:-step.value;values.push(value);}return {answer:value,values};
}
function renderSpec(s){
 const f=facts(s);let prompt,explanation,figure;
 if(s.kind==='count'||s.kind==='ordinal'){
  const ordinal=s.kind==='ordinal';
  const row=!s.layout||s.layout==='row';
  const columns=row?s.objects.length:Math.min(4,Math.ceil(s.objects.length/2));
  figure='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+(columns*54+12)+' '+(row?72:Math.ceil(s.objects.length/columns)*54+16)+'">'+s.objects.map((id,i)=>{
   const x=i%columns*54+32,y=Math.floor(i/columns)*54+28+(s.layout==='scattered'?i%3*5:0);
   const appearance=ordinal?' fill="'+(id===s.target?'#000':'#fff')+'" stroke="#000" stroke-width="2"/>':' fill="#dbeafe" stroke="#2563eb"/>';
   return s.shape==='square'?'<rect x="'+(x-15)+'" y="'+(y-15)+'" width="30" height="30"'+appearance:
    s.shape==='triangle'?'<polygon points="'+x+','+(y-17)+' '+(x-17)+','+(y+14)+' '+(x+17)+','+(y+14)+'"'+appearance:
    '<circle cx="'+x+'" cy="'+y+'" r="17"'+appearance;
  }).join('')+'</svg>';
  const shapeName={square:'正方形',triangle:'三角形'}[s.shape]||'圆';
  const direction=s.direction==='right'?'右':'左';
  prompt=ordinal?'从'+direction+'边数，涂黑的圆排第几？':'数一数，图中一共有几个'+shapeName+'？';
  explanation=ordinal?'从'+direction+'边开始依次点数，涂黑的圆是第 '+f.answer+' 个。':'逐个点数，不重复、不遗漏，一共有 '+f.answer+' 个。';
 }else if(s.kind==='neighbor'){
  prompt=s.value+' 的'+(s.direction==='after'?'后面':'前面')+'一个数是几？';explanation='按顺序数，'+s.value+' 的'+(s.direction==='after'?'后一个':'前一个')+'数是 '+f.answer+'。';
  if(s.representation==='visual'){const cards=s.direction==='after'?[String(s.value),'?']:['?',String(s.value)];figure='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 90">'+cards.map((label,i)=>'<rect x="'+(i*120+12)+'" y="10" width="86" height="68" rx="8" fill="#eff6ff" stroke="#2563eb"/><text x="'+(i*120+55)+'" y="55" text-anchor="middle" font-size="30" fill="#172033">'+label+'</text>').join('')+'<text x="114" y="54" text-anchor="middle" font-size="22" fill="#172033">→</text></svg>';}
 }else{
  const expr=s.initial+s.steps.map(x=>' '+x.op+' '+x.value).join('');prompt='按从左到右的顺序计算：'+expr+' = ____。';let value=s.initial;
  explanation=s.steps.map(x=>{const previous=value;value+=x.op==='+'?x.value:-x.value;return previous+' '+x.op+' '+x.value+' = '+value;}).join('；')+'。';
  if(s.representation==='visual'&&Object.hasOwn(CHAIN_OPERATION,s.kind)){
   prompt+='先算前两个数，再算第三个数。';
   const conditions=[{label:'原有',value:s.initial},...s.steps.map((step,index)=>({label:(index===0?'第一次':'第二次')+(step.op==='+'?'添上':'拿走'),value:step.value}))];
   figure='<svg xmlns="http://www.w3.org/2000/svg" width="360" viewBox="0 0 360 88">'+conditions.map(({label,value},index)=>{
    const x=index*120;
    return '<rect x="'+(x+3)+'" y="4" width="114" height="80" rx="8" fill="#eff6ff" stroke="#2563eb"/><text x="'+(x+60)+'" y="31" font-size="16" text-anchor="middle" fill="#172033">'+label+'</text><text x="'+(x+60)+'" y="65" font-size="24" text-anchor="middle" fill="#172033">'+value+'</text>';
   }).join('')+'</svg>';
  }else if(s.representation==='visual'){
   prompt='看图按顺序计算：'+expr+' = ____。每个圆表示1个，打叉表示拿走。';
   const groups=[{label:'原有',value:s.initial},...s.steps.map(x=>({label:x.op==='+'?'添上':'拿走',value:x.value,removed:x.op==='-'}))];
   figure='<svg xmlns="http://www.w3.org/2000/svg" width="360" viewBox="0 0 360 '+(groups.length*62)+'">'+groups.map((g,i)=>{
    const y=i*62+30,n=Math.max(0,Math.min(10,g.value));
    return '<text x="8" y="'+(y+5)+'" font-size="18" fill="#172033">'+g.label+' '+g.value+'</text>'+(g.value===0?'<text x="130" y="'+(y+5)+'" font-size="18" fill="#172033">空（0）</text>':'')+Array.from({length:n},(_,j)=>{const x=130+j*22;return '<circle cx="'+x+'" cy="'+y+'" r="8" fill="#dbeafe" stroke="#2563eb"/>'+(g.removed?'<line x1="'+(x-7)+'" y1="'+(y-7)+'" x2="'+(x+7)+'" y2="'+(y+7)+'" stroke="#172033" stroke-width="2"/><line x1="'+(x-7)+'" y1="'+(y+7)+'" x2="'+(x+7)+'" y2="'+(y-7)+'" stroke="#172033" stroke-width="2"/>':'');}).join('');
   }).join('')+'</svg>';
  }
 }
 return {prompt,answer:String(f.answer),explanation,...(figure?{figure}:{})};
}
function renderPracticeCandidate(candidate,context,{model}={}){
 if(!candidate||typeof candidate!=='object')invalid('候选题目无效');
 if(candidate.topicId&&candidate.topicId!==context.topic.id)invalid('候选知识点不匹配');
 const indexes=candidate.criterionIndexes;
 if(!Array.isArray(indexes)||!indexes.length||indexes.some(i=>!Number.isInteger(i)||!context.criteria.some(c=>c.index===i)))invalid('掌握标准编号无效');
 const mathSpec=normalizeSpec(candidate.mathSpec),proposedAnswer=String(candidate.answer??'').trim().slice(0,2000);
 if(!proposedAnswer)invalid('候选缺少答案');
 const rendered=mathSpec?renderSpec(mathSpec):{prompt:String(candidate.prompt||'').trim().slice(0,1000).trimEnd(),answer:proposedAnswer.trimEnd(),explanation:String(candidate.explanation||'').trim().slice(0,2000).trimEnd()};
 if(!mathSpec&&candidate.figure){rendered.figure=safeSvg(candidate.figure);if(!rendered.figure)invalid('配图格式无效');}
 if(!rendered.prompt)invalid('候选缺少可展示题干');
 const choices=mathSpec||candidate.choices===undefined?undefined:normalizeChoices(candidate.choices,proposedAnswer);
 if(choices)rendered.answer=choiceKey(rendered.answer);
 const origin={kind:'ai',createdAt:new Date().toISOString()};
 if(typeof model==='string'&&model.trim())origin.model=model.trim();
 return {itemId:randomUUID(),topicId:context.topic.id,sourceVersion:context.topic.sourceVersion,topicName:context.topic.name,topicGrade:context.topic.grade,topicSemester:context.topic.semester,criterionIndexes:[...new Set(indexes)],purpose:context.criteria.find(c=>c.index===indexes[0]).text,...rendered,...(choices?{choices}:{}),proposedAnswer,mathSpec,answerFormat:choices?'choice':mathSpec||/^[+-]?\d+$/.test(rendered.answer)?'number':'text',origin,
  ...(validQuestionType(candidate.questionType)?{questionType:candidate.questionType}:{})};
}
function choiceKey(value){return String(value??'').normalize('NFKC').trim().toUpperCase();}
const validChoiceKey=key=>/^(?:[A-Z]|[1-9]\d?)$/.test(key);
function normalizeChoices(choices,answer){
 if(!Array.isArray(choices)||choices.length<2||choices.length>6)invalid('选择题选项数量无效');
 const result=choices.map(choice=>{
  const key=choiceKey(choice?.key);
  const text=String(choice?.text||'').trim().slice(0,1000);
  const figure=choice?.figure?safeSvg(choice.figure):null;
  if(!validChoiceKey(key)||(!text&&!figure)||(choice?.figure&&!figure))invalid('选项内容无效');
  return {key,text,...(figure?{figure}:{})};
 });
 if(new Set(result.map(c=>c.key)).size!==result.length||!result.some(c=>c.key===choiceKey(answer)))invalid('选择题答案与选项不匹配');
 return result;
}
module.exports={renderPracticeCandidate,normalizeSpec,facts,renderSpec,normalizeChoices,RULE_VERSION};

const check=(name,status,scope,reason='')=>({name,status,scope,reason});
function practiceContentHash(q,version=RULE_VERSION){return hash({prompt:q.prompt,answer:q.answer,explanation:q.explanation,figure:q.figure,choices:q.choices,mathSpec:q.mathSpec,proposedAnswer:q.proposedAnswer,topicId:q.topicId,sourceVersion:q.sourceVersion,criterionIndexes:q.criterionIndexes,purpose:q.purpose,origin:q.origin,questionType:q.questionType,...(version!=='2'?{answerFormat:q.answerFormat,hideChoiceText:q.hideChoiceText}: {})});}
function checkQuestion(q,context){
 const checks=[];const add=(...args)=>checks.push(check(...args));
 add('curriculum',q.topicId===context.topic.id&&q.sourceVersion===context.topic.sourceVersion?'pass':'fail','标准知识点与版本');
 add('content',q.prompt&&String(q.answer??'').trim()?'pass':'fail','题干与答案完整性');
 if(context.questionTypes?.length){
  const matches=context.questionTypes.includes(q.questionType) && (q.questionType!=='choice'||q.choices?.length>=2);
  add('question_type',matches?'pass':'fail','指定题型',matches?questionTypeLabels[q.questionType]:'本题未符合所选题型');
 }
 if(!q.mathSpec||!context.scope.policyId){add('mathematics','unknown','实际题面需独立求解','等待 AI 核对题意、图示与参考答案');return checks;}
 let s;
 try{s=normalizeSpec(q.mathSpec);}catch(e){add('structure','fail','受限数学结构',e.message);return checks;}
 if(!s){add('mathematics','unknown','未支持结构');return checks;}
 add('skill',context.scope.allowedSkills.includes(s.kind)?'pass':'fail','目标技能白名单');
 if(Object.hasOwn(CHAIN_OPERATION,s.kind)&&q.questionType&&q.questionType!=='calculation')add('structured_question_type','fail','结构题的实际作答类型','连加、连减算式要求计算得数');
 const f=facts(s),domain=context.scope.numericDomain;
 add('numeric_domain',f.values.every(n=>Number.isSafeInteger(n)&&n>=domain.min&&n<=domain.max)?'pass':'fail','输入、操作数和每一步中间量','允许范围 '+domain.min+'–'+domain.max);
 let validShape=true;
 if(s.kind==='add')validShape=s.steps.length===1&&s.steps[0].op==='+';
 else if(s.kind==='add_sub')validShape=s.steps.length>=2&&new Set(s.steps.map(x=>x.op)).size===2;
 else if(Object.hasOwn(CHAIN_OPERATION,s.kind))validShape=s.steps.length===2&&s.steps.every(step=>step.op===CHAIN_OPERATION[s.kind]);
 else if(s.kind==='ordinal')validShape=(context.scope.directions||['left']).includes(s.direction);
 add('structure',validShape?'pass':'fail','步骤数量与方向');
 if(s.kind==='ordinal'&&/^从[左右]边数，标有 [A-Z] 的圆排第几？$/.test(q.prompt)){
  add('ordinal_letter_shortcut','fail','序数题目标位置','旧版题面通过字母顺序给出了位置，请重新生成带标记的图题');
 }
 const rendered=renderSpec(s);
 add('display_consistency',['prompt','answer','explanation','figure'].every(k=>(q[k]??null)===(rendered[k]??null))?'pass':'fail','最终题干、答案、解析、图示同源');
 add('proposed_answer',String(q.proposedAnswer??q.answer).trim()===String(f.answer)?'pass':'fail','保留的候选原答案与程序结果');
 const indexes=q.criterionIndexes||[];
 const validIndexes=indexes.length&&indexes.every(i=>context.criteria.some(c=>c.index===i))&&q.purpose===context.criteria.find(c=>c.index===indexes[0])?.text;
 const assessedIndex=['neighbor','ordinal','subtract_chain'].includes(s.kind)?1:0;
 const assessesGoal=indexes.every(i=>i===assessedIndex);
 add('learning_goal',!validIndexes?'fail':assessesGoal?'pass':Object.hasOwn(CHAIN_OPERATION,s.kind)?'fail':'unknown','掌握标准与实际训练技能',assessesGoal?'':'该标准尚未由当前题型直接核验');
 if(q.prompt.length>80&&context.topic.grade<=2)add('reading_load','unknown','低年级建议阅读量','单题超过80字，需要人工核对');
 return checks;
}
function solveView(q){return {itemId:q.itemId,prompt:q.prompt,...(q.figure?{figure:safeSvg(q.figure)}:{}),...(q.choices?{choices:q.choices.map(c=>({key:c.key,...(q.hideChoiceText?{}:{text:c.text}),...(c.figure?{figure:safeSvg(c.figure)}:{})}))}:{}),answerFormat:q.answerFormat||'text'};}
const COUNT_UNITS=new Set('个 颗 粒 枚 块 根 支 枝 只 条 本 张 页 台 辆 朵 盒 袋 把 套 组 排 层 行 列 座 扇 件 双 对 杯 瓶 桶'.split(' '));
const OTHER_UNITS=new Set('秒 分钟 小时 天 周 个月 年 元 角'.split(' '));
const METRIC_UNITS=new Map([
 ['length', [['毫米','mm',1],['厘米','cm',10],['分米','dm',100],['米','m',1000],['千米','km',1000000]]],
 ['area', [['平方毫米','mm2',1],['平方厘米','cm2',100],['平方分米','dm2',10000],['平方米','m2',1000000],['公顷','ha',10000000000],['平方千米','km2',1000000000000]]],
 ['volume', [['立方毫米','mm3',1],['立方厘米','cm3',1000],['毫升','mL',1000],['立方分米','dm3',1000000],['升','L',1000000],['立方米','m3',1000000000]]],
 ['mass', [['克','g',1],['千克','kg',1000],['吨','t',1000000]]]
].flatMap(([dimension,units])=>units.flatMap(([unit,symbol,scale])=>[[unit,{unit,dimension,scale}],[symbol,{unit,dimension,scale}]])));
const COUNT_OBJECTS=new Map([
 ['个','苹果 梨 桃子 橘子 包子 人 学生 小朋友 盒子 书包 球 圆 正方形 三角形 长方形'],
 ['颗','珠子 糖 糖果 糖豆 棋子 弹珠 星星'],['粒','米 米粒 豆子 种子'],
 ['块','积木 饼干 糖 橡皮'],['支','笔 铅笔 钢笔 彩笔 蜡笔'],['根','小棒 木棒 绳子'],
 ['只','小鸟 鸡 鸭 鸭子 猫 狗 兔子'],['张','纸 卡片 桌子'],['本','书 练习本 本子']
].flatMap(([classifier,objects])=>objects.split(' ').map(object=>[classifier+object,classifier])));

function quantityUnit(value){
 return METRIC_UNITS.get(value)?.unit||(COUNT_UNITS.has(value)||OTHER_UNITS.has(value)?value:null);
}

function scalarQuantity(value,ordinal){
 if(value.length>100)return null;
 const normalized=value.normalize('NFKC').replace(/^−/,'-');
 const rank=ordinal&&normalized.match(/^第\s*([1-9]\d*)\s*个。?$/);
 if(rank)return {number:rank[1],unit:'个'};
 const match=normalized.match(/^([+-]?(?:\d+\s*\/\s*[1-9]\d*|\d+(?:\.\d+)?|\.\d+))\s*(?:([\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9]*)|\(([\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9]*)\))?。?$/u);
 if(!match)return null;
 const suffix=match[2]||match[3];
 const unit=quantityUnit(suffix);
 return suffix&&!unit?null:{number:match[1].replace(/\s/g,''),unit};
}

function targetQuantityUnit(prompt){
 if(prompt.indexOf('?')!==prompt.lastIndexOf('?'))return null;
 const formatUnits=[...prompt.matchAll(/(?:^|[。!?;,，、:：(\n])\s*(?:请\s*)?(?:答案\s*)?(?:用|以)\s*([\p{Script=Han}A-Za-z0-9]+?)\s*(?:为单位\s*)?(?:作答|回答|表示|填写|填空)\s*(?=$|[。!?;,，)\n])/gu)]
  .map(match=>quantityUnit(match[1])).filter(Boolean);
 if(prompt.includes('?')){
  const question=prompt.slice(0,prompt.indexOf('?')).split(/[。!;\n]/).at(-1);
  const requests=[...question.matchAll(/多少|几/g)];
  if(requests.length>1)return null;
  if(requests.length===1){
   const request=requests[0],asking=question.slice(0,request.index).split(/[,，:：]/).at(-1);
   if(/分别|各有|各是/.test(asking))return null;
   const target=question.slice(request.index+request[0].length).trim();
   const questionUnit=quantityUnit(target)||COUNT_OBJECTS.get(target);
   if(questionUnit)formatUnits.push(questionUnit);
  }
 }
 const units=new Set(formatUnits);
 return units.size===1?formatUnits[0]:null;
}

function compareIndependent(q,checks,result){
 if(result?.itemId===q.itemId&&result.ambiguous===true)return [check('independent','fail','独立求解发现歧义',String(result.summary||'题目条件不足或有互相冲突的答案').trim().slice(0,240))];
 if(!result||result.itemId!==q.itemId||result.answer===undefined||String(result.answer).trim()==='')return [check('independent','unknown','独立求解','缺少有效求解结果')];
 const actual=String(result.answer).trim(),expected=String(q.answer).trim();
 const evidence=`参考答案「${expected.slice(0,100)}」，独立答案「${actual.slice(0,100)}」`;
 if(q.answerFormat==='choice'){
  const selected=choiceKey(actual),reference=choiceKey(expected);
  if(validChoiceKey(selected)&&validChoiceKey(reference))return [check('independent',selected===reference?'pass':'fail','独立选项答案比较',evidence)];
  return [check('independent','unknown','选项答案需复核','无法识别有效的单选标号')];
 }
 const structureMatches=checks.some(c=>c.name==='display_consistency'&&c.status==='pass');
 const ordinal=structureMatches&&q.mathSpec?.kind==='ordinal';
 const solved=scalarQuantity(actual,ordinal),reference=scalarQuantity(expected,ordinal);
 const target=structureMatches&&['count','ordinal'].includes(q.mathSpec?.kind)?'个':targetQuantityUnit(String(q.prompt??'').normalize('NFKC').trim());
 if(target&&reference?.unit&&target!==reference.unit){
  return [check('independent','fail','参考答案单位与题目要求不符',evidence+`；题目要求用「${target}」作答，参考答案用了「${reference.unit}」`)];
 }
 if(solved&&reference){
  const referenceUnit=reference.unit||target,solvedUnit=solved.unit||target;
  const {fraction}=require('mathjs');
  let left=fraction(reference.number),right=fraction(solved.number);
  let basis=referenceUnit?`；按「${referenceUnit}」比较`:'';
  if(referenceUnit!==solvedUnit){
   const referenceMetric=METRIC_UNITS.get(referenceUnit),solvedMetric=METRIC_UNITS.get(solvedUnit);
   if(!referenceMetric||!solvedMetric){
    const reason=referenceUnit&&solvedUnit?'单位不同，需核对是否可换算':'题面无法确认裸数所用的单位';
    return [check('independent','unknown','数量单位需语义核对',evidence+'；'+reason)];
   }
   if(referenceMetric.dimension!==solvedMetric.dimension)return [check('independent','fail','独立数量答案量纲冲突',evidence+`；「${referenceUnit}」和「${solvedUnit}」属于不同量纲`)];
   left=left.mul(referenceMetric.scale);right=right.mul(solvedMetric.scale);
   basis=`；将「${referenceUnit}」与「${solvedUnit}」统一换算`;
  }
  const equal=left.equals(right);
  return [check('independent',equal?'pass':'fail','独立数值答案比较',evidence+basis+(equal?'；数值相等':'；数值不同'))];
 }
 return [check('independent','unknown','文本答案需人工核对','没有可靠的文本等价证明')];
}
function deriveQuality(items,meta){
 const state=checks=>checks.some(c=>c.status==='fail')?'blocked':!checks.length||checks.some(c=>c.status==='unknown')?'needs_review':'passed';
 const reports=items.map(item=>({...item,state:state(item.checks)}));
 return {...meta,state:meta.group?.status==='fail'||reports.some(i=>i.state==='blocked')?'blocked':meta.group?.status==='unknown'||!reports.length||reports.some(i=>i.state==='needs_review')?'needs_review':'passed',items:reports};
}
Object.assign(module.exports,{checkQuestion,solveView,compareIndependent,deriveQuality,practiceContentHash,choiceKey,validChoiceKey,scalarQuantity});
