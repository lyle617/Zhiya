// Explicit invocation only. Use public CMATH questions, never training examples.
const fs = require('node:fs')
const {parseEnv} = require('node:util')
const {DatabaseSync} = require('node:sqlite')
const {createHash} = require('node:crypto')
const config = process.argv[2] ? parseEnv(fs.readFileSync(process.argv[2],'utf8')) : process.env
const {SUB2API_BASE_URL:base,SUB2API_API_KEY:key,SUB2API_MODEL:model}=config
if(!base||!key||!model) throw Error('Missing managed model configuration')
const limit=Number(process.argv[3]||5)
if(!Number.isInteger(limit)||limit<1||limit>100) throw Error('Questions per grade must be between 1 and 100')
const path=require('node:path')
const root=path.resolve(process.env.ZHIYA_DATA_DIR||path.join(__dirname,'../../data'))
const db=new DatabaseSync(path.join(root,'content.sqlite'),{readOnly:true})
const questions=db.prepare('SELECT * FROM holdout WHERE grade=? ORDER BY id')
const resultsFile=path.join(root,'model-results.json')
const saved=fs.existsSync(resultsFile)?JSON.parse(fs.readFileSync(resultsFile)):{}
const normalize=value=>String(value).normalize('NFKC').trim().replace(/\.0+$/,'')
function rational(value){
  const match=/^(-?\d{1,18})(?:\.(\d{1,12})|\/([1-9]\d{0,17}))?$/.exec(normalize(value))
  if(!match)return null
  const [,integer,decimals='',denominator]=match
  return [BigInt(integer+decimals),denominator?BigInt(denominator):10n**BigInt(decimals.length)]
}
function equivalent(left,right){
  if(normalize(left)===normalize(right))return true
  const a=rational(left), b=rational(right)
  return Boolean(a&&b&&a[0]*b[1]===b[0]*a[1])
}
async function main(){
  for(let grade=1;grade<=6;grade++){
    const rows=questions.all(grade)
    const selected=Array.from({length:limit},(_,i)=>rows[Math.floor(i*rows.length/limit)])
    for(let i=0;i<selected.length;i+=10){
      const batch=selected.slice(i,i+10)
      const inputs=batch.map(({id,prompt})=>({id,prompt}))
      const messages=[
        {role:'system',content:'解答小学数学题，只输出一个 JSON 对象。键为题目 id，值为最终结果字符串，保留题目要求的精度，不带单位。'},
        {role:'user',content:JSON.stringify(inputs)}
      ]
      const hash=createHash('sha256').update(JSON.stringify([model,messages,batch.map(x=>x.gold)])).digest('hex')
      if(!saved[hash]){
        const start=Date.now()
        const response=await fetch(base.replace(/\/$/,'')+'/chat/completions',{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(90000),
          headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
          body:JSON.stringify({model,messages,stream:false})
        })
        if(!response.ok) throw Error('HTTP '+response.status)
        const answer=await response.json()
        const content=answer.choices[0].message.content
        const values=JSON.parse(content.slice(content.indexOf('{'),content.lastIndexOf('}')+1))
        const scores=batch.map(row=>({
          id:row.id,actual:values[row.id]??null,expected:row.gold,
          equal:Object.hasOwn(values,row.id)&&equivalent(values[row.id],row.gold)
        }))
        saved[hash]={model,served:answer.model,grade,elapsedMs:Date.now()-start,
          tokens:answer.usage?.total_tokens,scores,when:new Date().toISOString()}
        fs.writeFileSync(resultsFile+'.tmp',JSON.stringify(saved,null,2))
        fs.renameSync(resultsFile+'.tmp',resultsFile)
      }
      const result=saved[hash]
      console.log(grade,i,result.scores.filter(s=>s.equal).length,result.scores.length,result.elapsedMs)
    }
  }
}
main().catch(e=>{
  console.error('Evaluation failed',e.name,e.cause?.code||(/^HTTP/.test(e.message)?e.message:'check response'))
  process.exitCode=1
})
