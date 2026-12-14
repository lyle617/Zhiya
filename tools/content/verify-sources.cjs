// Node 22+, curl. Only read public data, never execute downloaded scripts.
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const tax = ['xiaoyang111222/cn-math-taxonomy', '13f1686e2b300b2528450afef2a039fd0fec81b5']
const sources = {
  math23: ['ShichaoSun/math_seq2tree', 'd2310d08818ef073d75a3e736f2c0ee0c0aac02a', 'data/Math_23K.json'],
  topics: [...tax, 'data/topics.json'],
  questions: [...tax, 'data/questions.json'],
  apeValidation: ['Chenny0808/ape210k','52c52ebb517fdcd3dc69e908cc45f8bb0a121094','data/valid.ape.json'],
  chinese: ['capric8416/zh-lang-textbook','b665e68ca3cd920cbcf4fec64967a30926d5314f','json_reviewed/zh-lang-grade2a-textbook-struct.json'],
  english: ['cyforkk/pep-english-words','5eb4e643c7bebe504317ecb133eaa182252d40bd','public/data/textbooks/pep-primary-g3-s1.json'],
  poems: ['xiaowen-pm/Ancient-Chinese-Poems-for-Primary-School','89f4d2066cc1431b0ee0d15351573537da5496d7','src/data/poems.json'],
  strokes: ['chanind/hanzi-writer-data','68d10a4b21150cae5e1ebbd223eed289cf32d90c','data/暮.json'],
  cmath: ['XiaoMi/cmath','9fa13ef0b2d03f5a18c1ace7001248d3981d65ea','datasets/cmath_dev.jsonl']
}
const selected = process.argv.slice(2)
const resultsPath = path.join(path.resolve(process.env.ZHIYA_DATA_DIR||path.join(__dirname,'../../data')), 'source-results.json')
fs.mkdirSync(path.dirname(resultsPath),{recursive:true})
const previous = fs.existsSync(resultsPath) ? JSON.parse(fs.readFileSync(resultsPath,'utf8')) : {}
const results = selected.length ? previous : {}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const unique = rows => new Set(rows.map(row => row.id)).size
function analyze(name, value) {
  switch (name) {
    case 'topics': {
      const primary = value.filter(t => /^cnm_p\d+$/.test(t.id) && t.grade >= 1 && t.grade <= 6)
      return {rows:value.length, primaryMath:primary.length, multiplication:primary.find(t=>t.id==='cnm_p039')?.name}
    }
    case 'questions': {
      const primary = value.filter(q=>/^cnm_p\d+$/.test(q.topicId))
      return {rows:value.length, primaryIdRows:primary.length, unique:unique(primary), target:primary.filter(q=>q.topicId==='cnm_p039').length}
    }
    case 'math23':
    case 'apeValidation':
      return {
        ...simpleEquations(value),
        rows:value.length, unique:unique(value),
        missing:value.filter(q=>!q.original_text || !q.equation || !String(q.ans ?? '').trim()).length,
        figureCues:value.filter(q=>/如图|下图|图中|右图|左图/.test(q.original_text)).length,
        gradePresent:value.filter(q=>q.grade!=null).length,
        identicalStems:value.length-new Set(value.map(q=>q.original_text?.replace(/\s+/g,''))).size
      }
    case 'english':
      return value.units.map(unit=>({unit:unit.id,count:unit.words.length,colors:unit.words.filter(w=>['red','green','blue'].includes(w.en)).map(w=>w.en)}))
    case 'chinese': {
      const text=JSON.stringify(value)
      const terms=['小蝌蚪找妈妈','彩虹','去外婆家','雪孩子','暮色','清晰','逐渐']
      return {schema:value.schema_version,found:terms.filter(t=>text.includes(t)),missing:terms.filter(t=>!text.includes(t))}
    }
    case 'poems':
      return {rows:value.length,unique:unique(value),missing:value.filter(p=>!p.title||!p.author).length,example:value.find(p=>p.title==='静夜思')?.tag}
    case 'strokes':
      if (!value.strokes.length || value.strokes.length!==value.medians.length) throw Error('stroke/path mismatch')
      return {character:'暮',strokes:value.strokes.length,tracks:value.medians.length}
    case 'cmath':
      return {rows:value.length,grades:[1,2,3,4,5,6].map(g=>value.filter(x=>+x.grade===g).length),missing:value.filter(x=>!x.input||x.golden==null).length}
  }
}
function simpleEquations(rows) {
  let checked=0, conflicts=0
  for(const row of rows) {
    const match=/^(?:x=)?(\d+)([+*/-])(\d+)$/.exec(row.equation?.replace(/\s/g,''))
    if(!match || !/^\d+$/.test(String(row.ans))) continue
    const [,left,operator,right]=match
    const a=BigInt(left), b=BigInt(right), answer=BigInt(row.ans)
    const valid={'+':a+b===answer,'-':a-b===answer,'*':a*b===answer,'/':b!==0n && a===b*answer}
    checked++
    if(!valid[operator]) conflicts++
  }
  return {checked,conflicts}
}
function parseRecords(name,text) {
  if(name==='math23' && text.startsWith('{')) {
    const lines=text.split(/\r?\n/)
    if(lines.length%7) throw Error('Incomplete Math23K record')
    const records=[]
    for(let i=0;i<lines.length;i+=7) records.push(JSON.parse(lines.slice(i,i+7).join('\n')))
    return records
  }
  if(name==='cmath'||name==='apeValidation')return text.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line))
  return JSON.parse(text)
}
function probe(name, source) {
  const [repo,version,file]=source
  const urls=[
    'https://cdn.jsdelivr.net/gh/'+repo+'@'+version+'/'+encodeURI(file),
    'https://raw.githubusercontent.com/'+repo+'/'+version+'/'+encodeURI(file)
  ]
  const errors=[]
  for(const url of urls) {
    try {
      const bytes=execFileSync('curl',['-fsSL','--max-time','24','--max-filesize','70000000',url],{maxBuffer:70000000,stdio:['ignore','pipe','pipe']})
      const text=bytes.toString('utf8').trim()
      const json=parseRecords(name,text)
      const checks=analyze(name,json)
      return {url,bytes:bytes.length,sha256:sha(bytes),checks}
    } catch(error) {
      errors.push(error.stderr?.toString().trim()||error.message.slice(0,125))
    }
  }
  process.exitCode=1
  return {urls,errors}
}
for(const name of selected.length ? selected : Object.keys(sources)) {
  if (!sources[name]) throw Error('Unknown sample: '+name)
  const result=probe(name,sources[name])
  results[name]=result
  console.log(name,JSON.stringify(result.checks||result.errors))
  const tmp=resultsPath+'.'+process.pid
  fs.writeFileSync(tmp,JSON.stringify(results,null,2)+'\n')
  fs.renameSync(tmp,resultsPath)
}
