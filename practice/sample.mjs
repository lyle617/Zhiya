import {lessons} from './math.mjs'
import {fingerprint} from './resources.mjs'

// Authored examples for a clean installation. The full pack is built separately.
export function sampleBank() {
  const units = []
  function add(subject,grade,term,id,title,method,pitfall,items) {
    const book = 'sample-'+subject+grade+term
    units.push({id,book,subject,grade,term,title,section:'示例练习',goal:title,method,pitfall,
      extension:false,items:items.map(q=>({...q,unit:id,key:fingerprint(q.stem)}))})
  }
  for (const [id,grade,term,title] of [[10,1,'上','10以内的加法'],[25,1,'下','十几减9'],
    [39,2,'上','2～6的乘法口诀'],[50,2,'下','有余数的除法']]) {
    const row=lessons.get(id)
    add('数学',grade,term,'cnm_p'+String(id).padStart(3,'0'),title,row.method,row.pitfall,row.items)
  }
  for (const [grade,term,pairs] of [
    [1,'上','天 tiān,日 rì,人 rén,口 kǒu,山 shān,火 huǒ'],
    [1,'下','春 chūn,风 fēng,雪 xuě,花 huā,雨 yǔ,鸟 niǎo'],
    [2,'上','树 shù,海 hǎi,桥 qiáo,船 chuán,星 xīng,月 yuè'],
    [2,'下','柳 liǔ,诗 shī,桃 táo,草 cǎo,雷 léi,灯 dēng']
  ]) {
    const words=pairs.split(',').map(pair=>pair.split(' '))
    const items=words.map(([word,answer],i)=>{
      const options=[answer,words[(i+1)%6][1],words[(i+2)%6][1]]
      return {stem:'选出“'+word+'”的读音。',answer,options:options.slice(i%3).concat(options.slice(0,i%3)),
        explanation:'“'+word+'”读作 '+answer+'。',source:'知芽示例',level:'基础',type:'选拼音'}
    })
    add('语文',grade,term,'sample.zh.'+grade+term,'字音辨认','先看清字形，再辨认声调。','声调混淆',items)
  }
  return {units,audit:[]}
}
