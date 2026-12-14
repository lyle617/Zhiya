import test from 'node:test'
import assert from 'node:assert/strict'
import {bank} from './bank.mjs'
import {generate, grade, publicItem} from './engine.mjs'

const math=bank.units.find(x=>x.id==='cnm_p039')
const request={unit:'cnm_p039',sourceMode:'bank',scene:'sync',count:3}
test('覆盖四册数学与语文，保留原题和出处',()=>{
  const topics=bank.units.filter(x=>x.subject==='数学')
  assert.equal(topics.length,bank.kind==='sample'?4:103)
  assert.equal(new Set(topics.map(x=>x.id)).size,topics.length)
  for(const unit of topics){
    assert(unit.items.length>=3,unit.title)
    assert(unit.method&&unit.pitfall&&unit.goal,unit.title)
    if(bank.kind==='sample'){
      assert.equal(unit.section,'示例练习')
      assert.equal(unit.items.length,6)
      assert(unit.items.every(q=>q.source.startsWith('知芽')))
    }else{
      assert(unit.extension||unit.page,unit.title)
    }
    assert.equal(new Set(unit.items.map(q=>q.stem)).size,unit.items.length)
  }
  if(bank.kind==='sample')return
  assert(math.items.some(q=>q.source==='cnm_p039_q1'&&q.answer==='12'))
  assert(!math.items.some(q=>q.source==='cnm_p039_q4'))
  assert(bank.units.some(x=>x.title==='小蝌蚪找妈妈'&&x.items.length>=6))
  assert(bank.units.some(x=>x.title==='我是什么'&&x.items.some(q=>q.stem.includes('海洋')||q.answer==='海洋')))
})
test('六个场景，题面不泄答，服务端判定',async()=>{
  for(const scene of ['sync','mistake','transfer','weak','unit','print']){
    const items=await generate({...request,scene,cause:'混淆乘法与加法',original:'3×4＝？'},[])
    assert.equal(items.length,3)
    for(const item of items){
      assert(!('answer' in publicItem(item)))
      assert(!('explanation' in publicItem(item)))
      assert(grade(item,item.answer))
      assert(!grade(item,'错误对照'))
    }
  }
  await assert.rejects(generate({...request,sourceMode:'dynamic'},[]))
  await assert.rejects(generate({...request,count:7},[]))
})
test('AI 生成与盲核分开，校验失败阻断',async()=>{
  let calls=0
  const options={...request,sourceMode:'ai'}
  const call=async(role,input)=>{
    calls++
    if(role==='generate')return [3,4,5].map(n=>({stem:n+'×6＝？',answer:String(n*6),explanation:'用六的乘法口诀。',expression:n+'*6',type:'填空'}))
    assert(!JSON.stringify(input).includes('"answer"'))
    return [18,24,30].map(n=>({result:String(n),valid:true}))
  }
  assert.equal((await generate(options,[],call)).length,3)
  assert.equal(calls,2)
  await assert.rejects(generate(options,[],async()=>[{stem:'如图求 x',answer:'12'}]))
  await assert.rejects(generate(options,[],async(role,data)=>role==='verify'?[]:call(role,data)))
})
test('忽略伪造单元、超纲口诀及同字多处填空',async()=>{
  for(const override of [{unit:'cnm_p042'},{stem:'7×8＝？',answer:'56'}]){
    const model=async role=>role==='verify'?[override.answer||'12','16','20'].map(result=>({valid:true,result})):
      [3,4,5].map((n,i)=>({stem:n+'×4＝？',answer:String(4*n),explanation:'用乘法口诀。',...(i===0?override:{})}))
    await assert.rejects(generate({...request,sourceMode:'ai'},[],model))
  }
  for(const u of bank.units)for(const q of u.items){
    if(q.type==='课文填空')assert.equal(q.stem.split(/□+/).length,2)
  }
})
