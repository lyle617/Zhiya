import {createHash, randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import fs from 'node:fs'
import path from 'node:path'

export const dataRoot = path.resolve(process.env.ZHIYA_DATA_DIR ||
  fileURLToPath(new URL('../data/', import.meta.url))) + path.sep
export const installedPack = path.join(dataRoot, 'packs', 'primary.json')
const digest = data => createHash('sha256').update(data).digest('hex')
export const fingerprint = stem => digest(stem.normalize('NFKC').replace(/\s+/g, ''))
const string = value => typeof value === 'string' && value.trim().length > 0

export function encodePack(kind, bank) {
  const payload = {version: 1, kind, units: bank.units, audit: bank.audit}
  return JSON.stringify({...payload, sha256: digest(JSON.stringify(payload))}) + '\n'
}

export function parsePack(text) {
  const {sha256, ...payload} = JSON.parse(text)
  if (payload.version !== 1 || !['sample','primary'].includes(payload.kind) ||
      sha256 !== digest(JSON.stringify(payload)) || !Array.isArray(payload.units) ||
      !Array.isArray(payload.audit)) throw Error('题包版本或校验和无效')
  const ids = new Set()
  const books = new Set()
  for (const u of payload.units) {
    if (![1,2].includes(u.grade) || !['上','下'].includes(u.term) ||
        !['数学','语文'].includes(u.subject) || ![u.id,u.book,u.title,u.section,u.goal,u.method,u.pitfall].every(string) ||
        ids.has(u.id) || !Array.isArray(u.items) || u.items.length < 3) {
      throw Error('课次不完整或重复：'+u.id)
    }
    ids.add(u.id)
    books.add(u.subject+u.grade+u.term)
    const keys = new Set()
    for (const q of u.items) {
      if (q.unit !== u.id || ![q.stem,q.answer,q.type,q.source,q.explanation,q.level].every(string) ||
          q.key !== fingerprint(q.stem) || keys.has(q.key) ||
          (q.options != null && (!Array.isArray(q.options) || q.options.length<2 ||
            !q.options.every(string) || !q.options.includes(q.answer) || new Set(q.options).size!==q.options.length))) {
        throw Error('题目无效：'+u.id)
      }
      keys.add(q.key)
    }
  }
  if (books.size !== 8 || !ids.has('cnm_p039')) throw Error('题包缺少基础册次或默认目标')
  if (payload.kind === 'primary' && payload.units.filter(u=>u.subject==='数学').length !== 103) {
    throw Error('完整题包须覆盖 103 个数学目标')
  }
  return {...payload,sha256}
}

export function readPack(file=installedPack) {
  if (!fs.existsSync(file)) throw Error('找不到题包。请先运行 npm run init。')
  return parsePack(fs.readFileSync(file, 'utf8'))
}

export function installPack(text, file=installedPack, replace=true) {
  const pack = parsePack(text)
  fs.mkdirSync(path.dirname(file), {recursive:true,mode:0o700})
  const tmp = file+'.'+randomUUID()+'.tmp'
  try {
    fs.writeFileSync(tmp, text, {mode:0o600,flag:'wx',flush:true})
    if (replace) fs.renameSync(tmp,file)
    else {
      try { fs.linkSync(tmp,file) }
      catch (e) {
        if (e.code !== 'EEXIST') throw e
        return readPack(file)
      }
    }
    return pack
  } finally {
    fs.rmSync(tmp,{force:true})
  }
}
