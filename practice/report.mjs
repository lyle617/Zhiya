import fs from 'node:fs'
import {readPack,dataRoot} from './resources.mjs'
const bank=readPack()
const lines=['# 一、二年级练习覆盖','','按教材目标统计。相同题面跨目标出现会分别计入条目，括号内为去重题干数。','']
for(const subject of ['数学','语文']){
  const units=bank.units.filter(u=>u.subject===subject)
  const all=units.flatMap(u=>u.items)
  console.log(subject,units.length,all.length,new Set(all.map(q=>q.key)).size,
    'source',all.filter(q=>/^(cnm_|Ape|Math23)/.test(q.source)).length)
  lines.push('## '+subject,'',units.length+' 个目标或课次，共 '+all.length+' 条（'+new Set(all.map(q=>q.key)).size+' 个题干）。','',
    '| 册次 | 课次或目标 | 单元 | 数量 | 讲法 | 易错点 |','|---|---|---|---:|---|---|')
  for(const u of units)lines.push('| '+[u.grade+u.term,u.title,u.section,u.items.length,u.method,u.pitfall].join(' | ')+' |')
  lines.push('')
}
lines.push('## 已筛入的外部题源','','| 目标 | 来源 | 题干 | 参考答案 |','|---|---|---|---|')
for(const u of bank.units)for(const q of u.items)if(/^(cnm_|Ape|Math23)/.test(q.source)){
  lines.push('| '+[u.title,q.source,q.stem,q.answer].join(' | ')+' |')
}
lines.push('','## 知识点原题复核队列','','| 编号 | 目标 | 处理 |','|---|---|---|')
for(const a of bank.audit)lines.push('| '+[a.id,a.unit,a.reason].join(' | ')+' |')
fs.writeFileSync(dataRoot+'practice-coverage.md',lines.join('\n')+'\n')
