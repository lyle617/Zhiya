// Build the local preview from a read-only material catalog. Requires Poppler.
const { DatabaseSync } = require('node:sqlite')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const base=path.resolve(process.env.ZHIYA_DATA_DIR||path.join(__dirname,'../../data'))
const dir=path.join(base,'m0')
const root = path.join(base,'textbook-library')
if (!root) throw Error('Pass the textbook-library directory')
const db = new DatabaseSync(path.join(root,'catalog.sqlite'), {readOnly:true})
const rows = db.prepare("SELECT bookId,subject,edition,grade,term,pageCount FROM books WHERE kind='textbook' ORDER BY grade,subject,edition,term").all()
db.close()
const output = path.join(dir,'materials')
fs.mkdirSync(output,{recursive:true})
fs.copyFileSync(path.join(__dirname,'books.html'),path.join(dir,'books.html'))
const candidate = path.join(output,'zh-g6-upper-candidate.pdf')
if (fs.existsSync(candidate)) {
  const bookId=crypto.createHash('sha256').update(fs.readFileSync(candidate)).digest('hex')
  if (bookId!=='9916db7cc39a5f13df599a8e221399e6a92b7e28668b185ddb56673e94ea1192') throw Error('Verify new PDF before updating catalog')
  rows.push({bookId,subject:'语文',edition:'人教版',grade:6,term:'上',pageCount:142,candidate:true})
}
for (const row of rows) {
  const file = row.candidate ? candidate : path.join(root,'books',row.bookId+'.pdf')
  const cover = path.join(output,row.bookId+'.jpg')
  if(!fs.existsSync(cover)) {
    execFileSync('pdftoppm',['-singlefile','-scale-to','420','-jpeg',file,cover.slice(0,-4)],{stdio:'pipe'})
  }
  if(fs.statSync(cover).size < 500) throw Error('Empty cover '+row.bookId)
  row.cover = 'materials/'+row.bookId+'.jpg'
}
const minPath = path.join(dir,'minjiao.json')
if (fs.existsSync(minPath)) {
  for(const row of JSON.parse(fs.readFileSync(minPath,'utf8'))) {
    if (!row.bookId) continue
    const pdf = fs.readFileSync(path.join(output,row.file))
    if(crypto.createHash('sha256').update(pdf).digest('hex')!==row.bookId) throw Error(row.file)
    rows.push(row)
  }
}
fs.writeFileSync(path.join(dir,'catalog.js'),'const catalog = '+JSON.stringify(rows,null,2)+'\n')
console.log('Book records and cover files:',rows.length)
