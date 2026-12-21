import {mathPractice,phonics,reading} from './supplement.mjs'
import {calibrateBooks,orderCourses} from './textbooks.mjs'
import fs from 'node:fs'
import gradeOne from './grade-one-math.json' with {type:'json'}
import {arithmetic} from '../packages/math-sandbox/src/index.ts'
import {DatabaseSync} from 'node:sqlite'
import {dataRoot,fingerprint} from './resources.mjs'
import {lessons} from './math.mjs'

const json=name=>JSON.parse(fs.readFileSync(dataRoot+'sources/'+name,'utf8'))
const books=JSON.parse(fs.readFileSync(dataRoot+'primary/resources.js','utf8').replace(/^const library = /,'').trim().replace(/;$/,''))
const catalog=new DatabaseSync(dataRoot+'content.sqlite',{readOnly:true})
calibrateBooks(books,catalog,dataRoot)
const units=[]
const audit=[]
const clean=s=>s.normalize('NFKC').replace(/\s+/g,'').trim()
function add(unit,q){
  const key=fingerprint(q.stem)
  if(unit.items.some(t=>t.key===key))return
  unit.items.push({...q,key,unit:unit.id})
}
function base(b,e){
  return {book:b.id,subject:b.subject,grade:b.grade,term:b.term,page:e?.printed,
    pages:e?.pages||[],section:e?.section,items:[],reviewYear:2024,category:e?.category,subtitle:e?.subtitle}
}

// Strict allow-list for unchanged source wording and independent numeric recomputation.
const direct = new Map([
  ['每行2个座位,有6行。一共有多少个座位？'.normalize('NFKC'),[39,2*6]],
  ['每盒有5个皮球,一共6盒。一共有多少个?',[39,5*6]],
  ['18颗糖平均分给3人。每人几颗?',[46,18/3]],
  ['24本本子平均分成6份。每份几本?',[46,24/6]],
  ['20张贴纸平均分成4份。每份有多少张?',[46,20/4]],
  ['每行7个座位,有8行。一共有多少个座位?',[42,7*8]],
  ['每盒9支笔,有3盒。一共有多少支?',[42,9*3]],
  ['每盒有8本本子,一共6盒。一共有多少本?',[42,8*6]],
  ['56个气球平均分成7份。每份有多少个?',[44,56/7]],
  ['72支笔平均分成8份。每份几支?',[44,72/8]],
  ['63个气球平均分成9份。每份有几个?',[44,63/9]]
])
const original=catalog.prepare("SELECT * FROM question WHERE src='taxonomy' AND topic=? ORDER BY id")
function loadOriginal(unit,id){
  for(const row of original.all(unit.id)){
    const q=JSON.parse(row.raw)
    const ref=direct.get(clean(row.stem))
    const check=arithmetic(row.stem)
    let reason='需独立核对题意'
    if(row.disposition==='隔离')reason='上游隔离'
    else if(q.figure||q.choices?.length||/如图|下图|图中/.test(row.stem))reason='需带图或选项核对'
    else if(!q.explanation || !row.answer.trim())reason='缺解析或参考值'
    else if((ref?.[0]===id&&String(ref[1])===row.answer) ||
            (check&&Number.isInteger(check.value)&&String(check.value)===row.answer&&row.disposition==='算式相符待审题意')){
      add(unit,{source:row.id,stem:row.stem,answer:row.answer,explanation:q.explanation,
        type:'填空',level:({basic:'基础',challenge:'应用'})[q.difficulty]||'巩固'})
      reason='原题入选'
    }
    audit.push({id:row.id,unit:unit.id,reason})
  }
}
const topics=json('topics').filter(t=>/^cnm_p\d+$/.test(t.id)&&t.grade<=2)
for(const t of topics){
  const id=Number(t.id.slice(5))
  const b=books.find(b=>b.subject==='数学'&&b.grade===t.grade&&b.term===t.semester)
  const section=b.entries.find(e=>e.topics.some(v=>v.key===t.id))
  const pack=lessons.get(id)
  if(!pack)throw Error('缺少目标 '+t.id)
  const unit={...base(b,section),id:t.id,extension:!section,section:section?.title||'拓展 · 待核版本',
    title:t.name,goal:t.description,criteria:t.mastery_criteria,method:pack.method,pitfall:pack.pitfall}
  loadOriginal(unit,id)
  for(const q of pack.items)add(unit,q)
  units.push(unit)
}
// Keep the source wording and require an explicit quantity relation, not just small operands.
const external=catalog.prepare("SELECT id,src,stem,answer,expression FROM question WHERE src IN ('train','math23') AND disposition='待复核' AND length(stem)<50 AND length(expression)<=9")
for(const q of external.iterate()){
  const equation=/^x=(\d{1,2})([+*/-])(\d{1,2})$/i.exec(q.expression)
  if(!equation||!/^\d+$/.test(q.answer))continue
  const [a,b]=[Number(equation[1]),Number(equation[3])]
  const op=equation[2]
  const numbers=q.stem.match(/\d+/g)||[]
  if(numbers.length!==2||numbers.sort().join()!==[String(a),String(b)].sort().join())continue
  const target=Number(q.answer)
  if(!a||!b||target<0||target>100)continue
  const s=clean(q.stem)
  if(/方程|小数|分数|%|圆形|一圈|最少|最多|至少|图|相隔|每两|加倍|周长|面积|[=□()/]|毫米|升|吨|多少\.|是几\?多少|剩多少$/.test(s))continue
  if(/[米角]/.test(s)&&!/(多少米|多少角|几角|几米)/.test(s))continue
  let topic
  if(op==='*'&&a<=9&&b<=9&&/每.{1,9}\d+.{1,12}一共.{0,5}多少/.test(s))topic=Math.max(a,b)<=6?39:42
  if(op==='/'&&Math.max(b,target)<=9&&/平均分[给成].{0,10}每.{0,8}(几|多少)/.test(s))topic=Math.max(b,target)<=6?264:44
  if(op==='+'&&/一共[有是]?(多少|几)/.test(s)&&!/卖|拿走|多了|还剩|比|少了/.test(s))topic=target<=10?253:target<=20?296:35
  if(op==='-'&&/还剩(下)?(多少|几)/.test(s)&&!/比|又|每/.test(s))topic=a<=10?253:35
  if(!topic||arithmetic(q.expression.slice(2))?.value!==target)continue
  const unit=units.find(u=>u.id==='cnm_p'+String(topic).padStart(3,'0'))
  const formula=q.expression.slice(2).replace('*','×').replace('/','÷')
  add(unit,{stem:q.stem,answer:q.answer,level:'应用',type:'填空',
    source:(q.src==='train'?'Ape210K ':'Math23K ')+q.id,explanation:unit.method+' '+formula+'＝'+q.answer+'。'})
}
catalog.close()

const similar=['日目','土士','人大','口回','天夫','白百','木本','鸟乌','己已','力刀','入人','休体','晴睛','清晴','问间','住往','买卖','孩该','海每','妈吗','眼跟','河何','他她','桃跳','城诚','作昨','再在','拍怕','羊洋','池地','找我','纸低','园圆']
const groups=[...similar.map(s=>s.split(''))]
function syllable(s){return clean(s).toLowerCase().replace(/ü/g,'v')}
const kinds=['recognition','writing','words']
function phonetics(data){
  const readings=new Map()
  for(const chapter of data.contents.flatMap(u=>u.chapters).filter(c=>c.id?.startsWith('appendix-'))){
    for(const t of chapter.text||[]){
      if(!t.zh||!t.pinyin||!/^[\u4e00-\u9fff]+$/.test(t.zh))continue
      if(!readings.has(t.zh))readings.set(t.zh,new Map())
      readings.get(t.zh).set(syllable(t.pinyin),t.pinyin)
    }
  }
  return readings
}
function makeChoice(unit,stem,answer,others,type,reason){
  const options=[...new Set([answer,...others])].slice(0,3)
  if(options.length<2)return
  const offset=parseInt(fingerprint(stem).slice(0,8),16)%options.length
  add(unit,{stem,type,answer,options:options.slice(offset).concat(options.slice(0,offset)),
    explanation:reason,source:'知芽编题 · '+unit.title,level:'基础'})
}
function chinese(b){
  const file=({'1上':'zh1a','1下':'zh1b','2上':'chinese','2下':'zh2b'})[b.grade+b.term]
  const data=json(file)
  const readings=phonetics(data)
  const chapters=new Map(data.contents.flatMap(u=>u.chapters).map(c=>[c.id,c]))
  for(const e of b.entries){
    if(e.section==='附录')continue
    const ch=chapters.get(e.key)
    const unit={...base(b,e),id:file+'.'+e.key,title:e.title,extension:false,
      goal:'读准本课字词，能结合语境辨认和使用。',method:'先朗读，再对照原文找出相同的字词。',
      pitfall:'混淆相近的字形、声母或声调',criteria:['读音准确','能在原句中正确选词']}
    const terms=[...new Set(kinds.flatMap(k=>e[k]||[]))]
    unit.terms=terms
    const reading=word=>readings.get(word)?.size===1?[...readings.get(word).values()][0]:null
    const words=terms.filter(w=>reading(w))
    for(const word of words){
      const sound=reading(word)
      const choices=words.filter(w=>w!==word&&w.length===word.length&&syllable(reading(w))!==syllable(sound))
      const explain='“'+word+'”在本课读作 '+sound+'。'
      makeChoice(unit,'选出“'+word+'”的读音。',sound,choices.map(reading),'选拼音',explain)
      makeChoice(unit,'选出读作 '+sound+' 的字词。',word,choices,'选字词',explain)
    }
    const sentences=(Array.isArray(ch?.text)?ch.text:[]).map(t=>t.zh).filter(s=>typeof s==='string'&&s.length>=5&&s.length<=80)
    for(const sentence of sentences){
      const targets=terms.filter(w=>sentence.includes(w)).sort((a,b)=>b.length-a.length)
      const target=targets.find(w=>sentence.indexOf(w)===sentence.lastIndexOf(w))
      if(!target||!sentence.includes(target))continue
      if(sentence.includes('□'))continue
      const blank=sentence.replace(target,'□'.repeat(target.length))
      const explain='回到课文读一读：'+sentence
      add(unit,{stem:'按课文填字词：'+blank,answer:target,type:'课文填空',level:'巩固',
        explanation:explain,source:'课文摘句 · '+unit.title})
      const group=groups.find(g=>g.includes(target))
      if(group)makeChoice(unit,'按课文选择正确的字：'+blank,target,group,'形近字',explain)
    }
    if(e.key.includes('pinyin')){
      unit.method='先听声调，再逐个认读拼音。'
      for(const letter of e.title.split(/\s+/)){
        const others=e.title.split(/\s+/).filter(v=>v!==letter)
        if(others.length)makeChoice(unit,'找出与「'+letter+'」相同的拼音。',letter,others,'认读',unit.method)
      }
    }
    if(e.title==='小蝌蚪找妈妈'){
      const story='小蝌蚪先遇见鲤鱼妈妈，又遇见乌龟，最后找到了青蛙妈妈。'
      for(const [when,a] of [['最先遇见','鲤鱼妈妈'],['第二个遇见','乌龟'],['最后找到','青蛙妈妈']]){
        makeChoice(unit,story+'小蝌蚪'+when+'的是谁？',a,['鲤鱼妈妈','乌龟','青蛙妈妈'],'阅读理解','按“先、又、最后”找顺序。')
      }
    }
    if(!unit.items.length && (e.title==='快乐读书吧'||e.key.startsWith('intro-'))){
      const story=e.title==='快乐读书吧'?'小宁周六在图书馆借了一本童话书。晚上，她把故事讲给了弟弟。':'小宁背着书包走进学校。她先向老师问好，再和同桌一起读书。'
      const prompts=e.title==='快乐读书吧'
        ? [['哪天借书？','周六','周一','周五'],['谁来借书？','小宁','弟弟','妈妈'],['在哪里借书？','图书馆','教室','家里'],['借了什么书？','童话书','字典','画册'],['什么时候讲故事？','晚上','中午','早上'],['讲给谁听？','弟弟','姐姐','同桌']]
        : [['谁走进学校？','小宁','小月','乐乐'],['背着什么？','书包','水壶','玩具'],['走进哪里？','学校','公园','商店'],['向谁问好？','老师','同桌','妈妈'],['后来做什么？','读书','跑步','唱歌'],['和谁一起读书？','同桌','爸爸','老师']]
      unit.method='圈出人物和动作，再找出问题问的是谁或什么。'
      unit.pitfall='把不同人物的动作弄混'
      for(const [question,answer,...rest] of prompts)makeChoice(unit,story+question,answer,rest,'阅读理解',unit.method+' 答案是“'+answer+'”。')
    }
    if(unit.items.length)units.push(unit)
    else audit.push({id:unit.id,unit:e.title,reason:'缺少可靠的逐课题源'})
  }
}
for(const b of books.filter(b=>b.subject==='语文'))chinese(b)
const byId=new Map(units.map(unit=>[unit.id,unit]))
for(const [id,stem,answer,explanation,options] of mathPractice){
  const unit=byId.get('cnm_p'+String(id).padStart(3,'0'))
  if(options)makeChoice(unit,stem,answer,options,'选择',explanation)
  else add(unit,{stem,answer,explanation,type:'填空',source:'知芽编题 · '+unit.title,level:'应用'})
}
for(const [id,questions] of Object.entries(phonics)){
  const unit=byId.get(id)
  for(const [stem,answer,reason] of questions)makeChoice(unit,stem,answer,unit.title.split(/\s+/),'认读',reason)
}
for(const [id,passage,...questions] of reading){
  const unit=byId.get(id)
  for(const [question,answer,other] of questions){
    makeChoice(unit,passage+question,answer,[other],'阅读理解','读一读「'+passage+'」，找出与问题对应的词语。答案是「'+answer+'」。')
  }
}
const firstGrade=units.filter(u=>u.subject==='数学'&&u.grade===1&&!u.extension)
if(firstGrade.length!==50||Object.keys(gradeOne).length!==firstGrade.length)
  throw Error('一年级数学需覆盖全部 50 个同步目标')
const used=new Set(units.flatMap(u=>u.items.map(q=>q.key)))
for(const unit of firstGrade){
  const group=gradeOne[unit.id]
  if(group?.title!==unit.title||!group.refs.length||group.items.length<30)
    throw Error('母题或课次来源不完整：'+unit.title)
  const skills=new Set()
  const patterns=new Set()
  for(const q of group.items){
    const skill=q.skill.trim()
    const pattern=fingerprint(q.stem.replace(/[0-9０-９]+/g,'#'))
    const key=fingerprint(q.stem)
    if(!skill||skills.has(skill)||patterns.has(pattern)||used.has(key))
      throw Error('母题重复或缺少考法：'+unit.title+' '+skill)
    skills.add(skill)
    patterns.add(pattern)
    used.add(key)
    add(unit,{...q,type:q.options?'选择':'填空',source:'知芽母题 · '+unit.title})
  }
  unit.practiceRefs=group.refs
}
for(const unit of units){
  if(!unit.extension&&unit.items.length<6)throw Error('本课不足六题：'+unit.title)
}
export const bank={units:orderCourses(units),audit}
