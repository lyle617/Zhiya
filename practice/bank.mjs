import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {readPack,dataRoot} from './resources.mjs'
export {dataRoot,fingerprint} from './resources.mjs'
export {arithmetic} from '../packages/math-sandbox/src/index.ts'
function loadBank() {
  const file=process.env.SEED_DB_PATH || join(dataRoot,'curriculum-seed.db')
  if(!existsSync(file))return readPack()
  const seed=new DatabaseSync(file,{readOnly:true})
  try{
    const units=seed.prepare('SELECT meta_json FROM knowledge_nodes ORDER BY rowid').all().map(row=>JSON.parse(String(row.meta_json)))
    const kind=seed.prepare("SELECT value FROM kb_meta WHERE key='kind'").get()?.value || 'primary'
    return {units,kind:String(kind)}
  }finally{seed.close()}
}
export const bank = loadBank()
