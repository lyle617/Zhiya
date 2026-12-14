import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {serve} from './server.mjs'
import {bank,arithmetic} from './bank.mjs'
import {generate} from './engine.mjs'

test('全部课次可取三题，每题含解析，选项唯一，直接算式正确',async()=>{
  assert(bank.units.length>=8)
  for(const unit of bank.units){
    const rows=await generate({unit:unit.id,sourceMode:'bank',count:3,scene:unit.extension?'weak':'sync'})
    assert.equal(rows.length,3,unit.title)
    for(const q of unit.items){
      assert(q.stem&&q.answer&&q.explanation&&q.source,unit.title)
      if(q.type==='课文填空')assert(!q.stem.split('：').slice(1).join('：').includes(q.answer),q.stem)
      if(q.options){
        assert(q.options.includes(q.answer))
        assert.equal(new Set(q.options).size,q.options.length)
      }
      const calc=arithmetic(q.stem)
      if(calc)assert.equal(String(calc.value),q.answer,q.stem)
    }
  }
})
test('重复请求返回原份、隔离档案、答前隐藏、答后展开、错题追练',async t=>{
  const server=serve({filename:':memory:',model:null})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  async function post(path,data,profile=1){
    const result=await fetch(origin+'/api/'+path+'?profile='+profile,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)})
    return {status:result.status,data:await result.json()}
  }
  const request={requestKey:randomUUID(),unit:'cnm_p039',sourceMode:'bank',scene:'sync',count:3}
  const {data:sheet}=await post('create',request)
  assert.equal(sheet.items.length,3)
  assert.equal(sheet.items[0].answer,undefined)
  assert.equal((await post('create',request)).data.id,sheet.id)
  assert.equal((await post('create',{...request,count:4})).status,422)
  const lookup={id:sheet.id,index:0}
  assert.equal((await post('explain',lookup)).status,403)
  const submit={id:sheet.id,answers:['0','0','0']}
  assert.equal((await post('submit',submit,2)).status,422)
  const r=await post('submit',submit)
  assert.equal(r.data[0].correct,false)
  assert(!('answer' in r.data[0]))
  assert.deepEqual(await post('submit',submit),r)
  assert.equal((await post('explain',lookup,2)).status,403)
  assert((await post('explain',lookup)).data.answer)
  const next=await post('create',{...request,requestKey:randomUUID(),scene:'mistake',original:sheet.items[0].stem})
  assert(!next.data.items.some(q=>q.stem===sheet.items[0].stem))
  assert.equal((await post('create',{...request,sourceMode:'ai',requestKey:randomUUID()})).status,422)
})
