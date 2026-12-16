import {bank, arithmetic, fingerprint} from './bank.mjs'
import {randomInt} from 'node:crypto'
import {InputError} from '../packages/shared/src/index.ts'
export {InputError}

export const scenes={sync:'教材同步',mistake:'错题追练',transfer:'举一反三',weak:'薄弱强化',unit:'单元小测',print:'周末巩固卷'}
const goals={
  sync:'只练所选课次，从易到难。',mistake:'围绕已确认错因逐步纠错，最后独立复做。',
  transfer:'保留核心方法，换数字、提问方式和生活场景。',weak:'先练前置小步，再练完整目标。',
  unit:'覆盖本单元多个目标，每道题标记其目标编号。',print:'适合纸笔独立完成，优先复习错因，避免重复。'
}
export function publicItem(q){
  return {stem:q.stem,type:q.type,options:q.options,level:q.level,source:q.source,unit:q.unit,repeated:q.repeated}
}
const normalize=s=>String(s).trim().normalize('NFKC').replace(/\s+/g,' ').toLowerCase()
export function grade(q,answer){
  return normalize(answer)===normalize(q.answer)
}
function rotate(a){
  const out=a.slice()
  for(let i=out.length-1;i>0;i--){
    const j=randomInt(i+1)
    ;[out[i],out[j]]=[out[j],out[i]]
  }
  return out
}
function selectScope(unit,scene,history){
  const peers=bank.units.filter(u=>u.book===unit.book&&!u.extension)
  if(scene==='unit'||scene==='print'){
    const others=peers.filter(u=>u!==unit&&(scene==='print'||u.section===unit.section))
    if(unit.extension)return [unit]
    const errors=new Set(history.filter(e=>!e.correct).map(e=>e.unit))
    return [unit,...rotate(others).sort((a,b)=>Number(errors.has(b.id))-Number(errors.has(a.id)))]
  }
  return [unit]
}
function fromBank(scope,request,history){
  const seen=new Set(history.map(h=>h.key))
  const exclude=new Set([fingerprint(request.original||'')])
  const list=[]
  const priority=request.scene==='weak'?['基础','巩固','应用']:
    request.scene==='transfer'?['应用','巩固','基础']:[]
  const types=request.types||[]
  const focus=(request.cause||'')+' '+(request.original||'')
  function relevance(q){
    if(!['mistake','transfer','weak'].includes(request.scene))return 0
    if(/进位|退位/.test(focus)){
      const calc=arithmetic(q.stem)
      if(calc&&((calc.op==='+'&&calc.a%10+calc.b%10>=10)||
        (['-','−'].includes(calc.op)&&calc.a%10<calc.b%10)))return 4
    }
    if(/拼音|声调|读音/.test(focus)&&q.type==='选拼音')return 4
    if(/字形|形近/.test(focus)&&q.type==='形近字')return 4
    if(/乘法|口诀/.test(focus)&&q.stem.includes('×'))return 4
    return new Set([...q.stem].filter(s=>/[\u4e00-\u9fff]/.test(s)&&focus.includes(s))).size
  }
  const queues=scope.map(u=>rotate(u.items).filter(q=>!types.length||types.includes(q.type))
    .sort((a,b)=>Number(seen.has(a.key))-Number(seen.has(b.key)) ||
      relevance(b)-relevance(a)||
      priority.indexOf(a.level)-priority.indexOf(b.level)))
  function choose(q){
    if(!q||exclude.has(q.key))return
    exclude.add(q.key)
    list.push({...q,repeated:seen.has(q.key)})
  }
  for(const type of types)choose(queues.flat().find(q=>q.type===type&&!exclude.has(q.key)))
  for(const fresh of [true,false]){
    for(let n=0;n<request.count;n++){
      for(const queue of queues){
        if(list.length===request.count)break
        choose(queue.find(q=>!exclude.has(q.key)&&(!fresh||!seen.has(q.key))))
      }
    }
  }
  if(list.length!==request.count||types.some(t=>!list.some(q=>q.type===t))){
    throw new InputError('符合条件的原题不足，请调整题量、题型或切换到 AI 出题。')
  }
  return list
}

function validateCandidate(raw,scope,keys,types){
  const unit=scope.find(u=>u.id===raw?.unit) || (scope.length===1&&raw?.unit==null?scope[0]:null)
  if(!unit||typeof raw?.stem!=='string'||!raw.stem.trim()||raw.stem.length>300 ||
      typeof raw.answer!=='string'||!raw.answer.trim()||raw.answer.length>50||
      typeof raw.explanation!=='string'||!raw.explanation.trim()||raw.explanation.length>300)throw new InputError('题面、答案或讲解不完整')
  const stem=raw.stem.trim()
  const key=fingerprint(stem)
  if(keys.has(key))throw new InputError('重复题')
  keys.add(key)
  let options=raw.options
  const direct=arithmetic(stem)
  if(raw.type==='选择'&&unit.subject==='数学'&&!options&&direct&&Number.isInteger(direct.value)){
    const n=direct.value
    const alternatives=[n+1,n-1,n+10,n-10,direct.a+direct.b].filter(x=>x>=0&&x!==n)
    options=rotate([String(n),...[...new Set(alternatives)].slice(0,2).map(String)])
  }
  if(options!=null && (!Array.isArray(options)||options.length<2||options.length>4||
    options.some(x=>typeof x!=='string'||!x.trim()||x.length>80)||
    new Set(options.map(normalize)).size!==options.length||!options.includes(raw.answer)))throw new InputError('选项无效')
  if(/如图|下图|见图|图中|上图|答案[是为：:]|参考答案|根据图片/.test(stem))throw new InputError('缺图或提前给出答案')
  const type=raw.type||'填空'
  if(!['填空','选择','判断','选拼音','选字词','形近字','课文填空','阅读理解','认读'].includes(type)||
     (types.length&&!types.includes(type)))throw new InputError('题型不符')
  if(['选择','判断','选拼音','选字词','形近字','认读'].includes(type)&&!options)throw new InputError('缺少选项')
  const allText=[stem,raw.explanation,...(options||[])].join(' ')
  if(/方程|设\s*[xX]|未知数\s*[xy]|解\s*[xy]|负数|百分数|函数|平方根/.test(allText))throw new InputError('超出低年级方法')
  if(unit.subject==='数学'){
    const normalized=allText.normalize('NFKC')
    const limit=unit.grade===1?(unit.term==='上'?20:100):(unit.term==='上'?100:10000)
    if([...normalized.matchAll(/\d+/g)].some(x=>Number(x[0])>limit)||
        (unit.grade===1&&/[乘除×÷]/.test(normalized))||/\d+\.\d+/.test(normalized))throw new InputError('超出本册数域或运算')
    for(const s of [stem,raw.expression].filter(Boolean)){
      const result=arithmetic(s)
      if(result&&(!Number.isInteger(result.value)||result.value<0||!grade(raw,String(result.value))))throw new InputError('算术复核失败')
    }
    if(unit.id==='cnm_p039'){
      const numbers=stem.normalize('NFKC').match(/\d+/g)||[]
      if(numbers.some(n=>Number(n)>6||Number(n)<1)||/[+＋÷−-]/.test(stem.normalize('NFKC'))||
        (direct&&!['×','*'].includes(direct.op))||
        (raw.expression&&!/^[1-6]\s*[×*]\s*[1-6]$/.test(raw.expression)))throw new InputError('超出本课口诀')
    }
  }
  return {unit:unit.id,stem,key,type,options,answer:raw.answer.trim(),source:'AI 出题',
    explanation:raw.explanation,level:['基础','巩固','应用'].includes(raw.level)?raw.level:'巩固'}
}
export async function generate(request,history=[],model){
  const unit=bank.units.find(u=>u.id===request.unit)
  const {sourceMode,scene,count,types=[]}=request
  if(!unit||!Object.hasOwn(scenes,scene)||!['bank','ai'].includes(sourceMode)||
    !Number.isInteger(count)||count<3||count>6||!Array.isArray(types)||types.length>count||
    new Set(types).size!==types.length||types.some(t=>typeof t!=='string')||
    [request.cause,request.original].some(t=>t!=null&&(typeof t!=='string'||t.length>300)))throw new InputError('请检查课次、题型和题数。')
  if(unit.extension&&['sync','unit'].includes(scene))throw new InputError('这个目标的教材对应关系待核，请改选专项练习。')
  if(scene==='mistake'&&!request.original?.trim())throw new InputError('请先选择一道错题，或填写原题。')
  const scope=selectScope(unit,scene,history)
  if(sourceMode==='bank')return fromBank(scope,request,history)
  if(!model)throw new InputError('AI 服务尚未配置。请使用原始题库，或在启动服务时配置模型。')
  const targets=scope.slice(0,count).map(u=>({unit:u.id,title:u.title,goal:u.goal,section:u.section,method:u.method,terms:u.terms?.slice(0,30)}))
  const previous=history.filter(h=>scope.some(u=>u.id===h.unit))
  const context={subject:unit.subject,grade:unit.grade,term:unit.term,edition:'人教版',targets,count,types,
    scene:goals[scene],original:request.original,cause:request.cause,attempts:previous.length,
    mistakes:previous.filter(h=>!h.correct).length,avoid:previous.slice(0,12).map(h=>h.stem)}
  let reason=''
  for(let i=0;i<3;i++){
    const raw=await model('generate',{...context,retryReason:reason})
    try{
      if(!Array.isArray(raw)||raw.length!==count)throw new InputError('题量不符')
      const keys=new Set([fingerprint(request.original||''),...previous.map(h=>h.key)])
      const items=raw.map(q=>validateCandidate(q,scope.slice(0,count),keys,types))
      if(types.some(t=>!items.some(q=>q.type===t)))throw new InputError('题型覆盖不全')
      if(scene==='unit'&&targets.length>1&&new Set(items.map(q=>q.unit)).size<2)throw new InputError('单元小测须覆盖多个目标')
      const checks=await model('verify',{subject:unit.subject,grade:unit.grade,term:unit.term,
        items:items.map(q=>({stem:q.stem,options:q.options,target:targets.find(t=>t.unit===q.unit)?.title}))})
      if(!Array.isArray(checks)||checks.length!==count||items.some((q,j)=>checks[j]?.valid!==true||
        typeof checks[j].result!=='string'||!grade(q,checks[j].result)))throw new InputError('独立解答或教学检查未通过')
      return items
    }catch(error){
      if(!(error instanceof InputError))throw error
      reason=error.message
    }
  }
  throw new InputError('三轮审核未通过，未发布本组题。最后一次原因：'+reason)
}
