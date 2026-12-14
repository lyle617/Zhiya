import http from 'node:http'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import fs from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {fileURLToPath} from 'node:url'
import {bank,dataRoot} from './bank.mjs'
import {generate,grade,InputError,scenes,publicItem} from './engine.mjs'
import {configuredService} from './model.mjs'

const byId=new Map(bank.units.map(u=>[u.id,u]))
const typesOf=u=>[...new Set(u.items.map(q=>q.type))]
const catalog=bank.units.map(({items,terms,pages,...unit})=>({...unit,total:items.length,types:typesOf({items})}))
const files=new Map([['/', 'index.html'],['/style.css','style.css'],['/app.js','app.js']])
const mime={html:'text/html',js:'text/javascript',css:'text/css'}
const inProgress=new Map()
function visibleSheet(id,request,items,receipt){
  return {id,request,items:items.map(publicItem),receipt}
}

export function serve({filename=dataRoot+'practice.sqlite',model=configuredService()}={}){
  const db=new DatabaseSync(filename)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
  db.exec('CREATE TABLE IF NOT EXISTS sheets(id TEXT PRIMARY KEY, requestKey TEXT UNIQUE NOT NULL, digest TEXT NOT NULL, scope TEXT NOT NULL, request TEXT NOT NULL, items TEXT NOT NULL, receipt TEXT, created INTEGER NOT NULL)')
  db.exec('CREATE TABLE IF NOT EXISTS attempts(sheet TEXT, seq INTEGER, unit TEXT, key TEXT, stem TEXT, response TEXT, correct INTEGER, PRIMARY KEY(sheet,seq))')
  db.exec('CREATE INDEX IF NOT EXISTS scopeTime ON sheets(scope,created)')
  const load=db.prepare('SELECT * FROM sheets WHERE id=? AND scope=?')
  function sheetView(row){
    return visibleSheet(row.id,JSON.parse(row.request),JSON.parse(row.items),row.receipt?JSON.parse(row.receipt):null)
  }
  function history(scope){
    return db.prepare('SELECT a.* FROM attempts a JOIN sheets s ON s.id=a.sheet WHERE s.scope=? ORDER BY s.created DESC,a.seq').all(scope)
  }
  async function create(body,scope){
    const {requestKey,unit,scene,count,sourceMode,types,original,cause}=body
    if(!/^[a-z0-9-]{20,64}$/i.test(requestKey))throw new InputError('请求编号无效')
    const req={unit,scene,count,sourceMode,types,original,cause}
    const digest=createHash('sha256').update(JSON.stringify([scope,req])).digest('hex')
    const row=db.prepare('SELECT * FROM sheets WHERE requestKey=?').get(requestKey)
    const pending=inProgress.get(requestKey)
    if((row||pending)&&(row||pending).digest!==digest)throw new InputError('同一请求的选题条件已改变。')
    if(row)return sheetView(row)
    if(pending)return pending.promise
    const promise=(async()=>{
      const items=await generate(req,history(scope),model)
      const id=randomUUID()
      db.prepare('INSERT INTO sheets VALUES(?,?,?,?,?,?,NULL,?)').run(id,requestKey,digest,scope,JSON.stringify(req),JSON.stringify(items),Date.now())
      return visibleSheet(id,req,items,null)
    })()
    inProgress.set(requestKey,{promise,digest})
    try{return await promise}finally{inProgress.delete(requestKey)}
  }
  function submit(body,scope){
    const row=load.get(body.id,scope)
    if(!row)throw new InputError('练习不存在')
    const items=JSON.parse(row.items)
    const answers=body.answers
    if(!Array.isArray(answers)||answers.length!==items.length||
        answers.some((s,i)=>typeof s!=='string'||!s.trim()||s.length>80||
          (items[i].options&&!items[i].options.includes(s))))throw new InputError('请完成每一道题。')
    if(row.receipt){
      const result=JSON.parse(row.receipt)
      if(result.some((r,i)=>r.response!==answers[i]))throw new InputError('此练习已提交，请重新打开查看。')
      return result
    }
    const result=items.map((q,i)=>({response:answers[i],correct:grade(q,answers[i])}))
    db.exec('BEGIN IMMEDIATE')
    try{
      const insert=db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?,?,?)')
      items.forEach((q,i)=>insert.run(row.id,i,q.unit,q.key,q.stem,answers[i],Number(result[i].correct)))
      db.prepare('UPDATE sheets SET receipt=? WHERE id=?').run(JSON.stringify(result),row.id)
      db.exec('COMMIT')
      return result
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  const app=http.createServer(async(req,res)=>{
    function send(body,status=200){
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(body))
    }
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    try{
      const port=app.address().port
      if(!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host))return send({},403)
      const url=new URL(req.url,'http://'+req.headers.host)
      if(req.method==='GET'&&files.has(url.pathname)){
        const file=files.get(url.pathname)
        res.writeHead(200,{'Content-Type':mime[file.split('.').pop()]+'; charset=utf-8'})
        return res.end(fs.readFileSync(new URL('./public/'+file,import.meta.url)))
      }
      if(req.method==='GET'&&url.pathname==='/api/catalog')return send({catalog,scenes,ai:!!model,pack:bank.kind})
      const scope=url.searchParams.get('profile')
      if(!['1','2','3'].includes(scope))return send({error:'请选择本机学习档案'},400)
      if(req.method==='GET'&&url.pathname==='/api/history'){
        const sheets=db.prepare('SELECT id,created,request,receipt FROM sheets WHERE scope=? ORDER BY created DESC LIMIT 30').all(scope)
        const scores=sheets.map(row=>({id:row.id,created:row.created,request:JSON.parse(row.request),
          score:row.receipt?JSON.parse(row.receipt).filter(r=>r.correct).length:null}))
        const wrong=history(scope).filter(h=>!h.correct&&byId.has(h.unit)).slice(0,60)
        return send({sheets:scores,wrong})
      }
      if(req.method==='GET'&&url.pathname==='/api/sheet'){
        const row=load.get(url.searchParams.get('id'),scope)
        return row?send(sheetView(row)):send({},404)
      }
      if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||
         !req.headers['content-type']?.startsWith('application/json'))return send({},403)
      let raw=''
      req.setEncoding('utf8')
      for await(const part of req){
        raw+=part
        if(raw.length>12000)return send({error:'输入内容过长'},413)
      }
      const body=JSON.parse(raw)
      if(!body||typeof body!=='object')return send({},400)
      if(url.pathname==='/api/create')return send(await create(body,scope))
      if(url.pathname==='/api/submit')return send(submit(body,scope))
      if(url.pathname==='/api/explain'){
        const row=load.get(body.id,scope)
        if(!row?.receipt||!Number.isInteger(body.index))return send({},403)
        const item=JSON.parse(row.items)[body.index]
        if(!item)return send({},404)
        return send({answer:item.answer,explanation:item.explanation})
      }
      send({},404)
    }catch(e){
      if(e instanceof InputError)return send({error:e.message},422)
      if(e instanceof SyntaxError)return send({error:'提交格式无效'},400)
      send({error:'本次操作未完成，请重试。'},500)
    }
  })
  app.on('close',()=>db.close())
  return app
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const localConfig=join(homedir(),'.config','zhiya','practice.env')
  if(!process.env.ZHIYA_AI_CONFIG&&!process.env.SUB2API_BASE_URL&&fs.existsSync(localConfig)){
    process.env.ZHIYA_AI_CONFIG=localConfig
  }
  const app=serve()
  app.listen(Number(process.env.PORT||3216),'127.0.0.1',()=>console.log('知芽 http://127.0.0.1:'+app.address().port))
}
