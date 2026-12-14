import fs from 'node:fs'
import {installedPack, installPack, encodePack, readPack} from '../practice/resources.mjs'
import {sampleBank} from '../practice/sample.mjs'

const [mode,file,...rest] = process.argv.slice(2)
if (rest.length || (mode === '--pack' ? !file : file) ||
    (mode && !['--build','--pack','--verify'].includes(mode))) {
  throw Error('用法：npm run init [-- --pack <题包路径>]')
}
let pack
if (mode === '--build') {
  const {bank} = await import('../practice/compile.mjs')
  pack=installPack(encodePack('primary',bank))
} else if (mode === '--pack') {
  pack=installPack(fs.readFileSync(file,'utf8'))
} else if (mode === '--verify' || fs.existsSync(installedPack)) {
  pack=readPack()
} else {
  pack=installPack(encodePack('sample',sampleBank()),installedPack,false)
}
console.log(pack.kind==='sample'?'知芽示例题包':'知芽完整题包',pack.units.length,'个目标',
  pack.units.reduce((n,u)=>n+u.items.length,0),'条题目记录',pack.sha256)
