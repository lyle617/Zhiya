import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {encodePack, parsePack, readPack} from './resources.mjs'
import {sampleBank} from './sample.mjs'

test('fresh install, idempotent init and rejected replacement in an isolated directory', t=>{
  const root=mkdtempSync(join(tmpdir(),'zhiya clean '))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const init=fileURLToPath(new URL('../tools/init.mjs',import.meta.url))
  const run=(...args)=>execFileSync(process.execPath,[init,...args],{
    cwd:root,env:{ZHIYA_DATA_DIR:root},stdio:'pipe'
  })
  run()
  const file=join(root,'packs','primary.json')
  const sample=readPack(file)
  assert.equal(sample.kind,'sample')
  assert.equal(sample.units.length,8)
  const records=join(root,'practice.sqlite')
  writeFileSync(records,'existing')
  const next=sampleBank()
  next.units[0].title='新的示例'
  const replacement=join(root,'import.json')
  writeFileSync(replacement,encodePack('sample',next))
  run('--pack',replacement)
  run()
  run('--verify')
  assert.equal(readPack(file).units[0].title,'新的示例')
  const before=readFileSync(file)
  writeFileSync(replacement,before.toString().replace('新的示例','错误版本'))
  assert.throws(()=>run('--pack',replacement))
  assert.deepEqual(readFileSync(file),before)
  assert.equal(readFileSync(records,'utf8'),'existing')
  assert.throws(()=>parsePack(encodePack('primary',sampleBank())))
  next.units[0].items[0].stem='stale fingerprint'
  assert.throws(()=>parsePack(encodePack('sample',next)))
})
