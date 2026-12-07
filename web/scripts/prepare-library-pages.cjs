// Prepare public textbooks and fixed assessments using the same page renderer as the Web service.
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID, createHash} = require('node:crypto');
const {parseArgs, promisify} = require('node:util');
const {execFile} = require('node:child_process');
const catalog = require('../lib/textbook-library.cjs');

async function prepareBook(root, bookId) {
  const [book] = catalog.listBooks(root,{bookId});
  if (!book || !/^[a-f0-9]{64}$/.test(bookId)) throw new Error('找不到教材版本');
  const file = path.join(catalog.directoryFor(root),'books',bookId+'.pdf');
  await catalog.verifiedPdf(file,bookId);
  const db = catalog.openIndex(root,true);
  let document;
  try {
    const hashes = db.prepare('SELECT hash FROM page_images WHERE bookId=? AND pdfPage=?');
    await fs.mkdir(path.dirname(catalog.preparedFile(root,bookId,1)),{recursive:true,mode:0o700});
    for (let n=1; n<=book.pageCount; n++) {
      const dest = catalog.preparedFile(root,bookId,n);
      try {
        const hash = createHash('sha256').update(await fs.readFile(dest)).digest('hex');
        if (hashes.all(bookId,n).some(row=>row.hash===hash)) continue;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      document ||= await catalog.openDocument(file);
      const doc = await document.promise;
      if (doc.numPages !== book.pageCount) throw new Error('书库页数与原件不一致');
      const bytes = await catalog.pagePng(doc,n);
      const temp = dest+'.'+randomUUID()+'.part';
      try {
        await fs.writeFile(temp,bytes,{mode:0o600,flag:'wx'});
        catalog.rememberImage(db,bytes,bookId,n);
        await fs.rename(temp,dest);
      } finally { await fs.rm(temp,{force:true}); }
    }
  } finally {
    db.close();
    if (document) await document.destroy();
  }
}

async function prepareLibrary(root, workers) {
  const db = catalog.openIndex(root);
  if (!db) throw new Error('未找到已导入的公共教材库');
  let books;
  try { books = db.prepare('SELECT bookId,pageCount FROM books ORDER BY bookId').all(); }
  finally { db.close(); }
  if (!books.length) throw new Error('教材库为空');
  const queue = books.values();
  let completed=0, pages=0;
  const run = promisify(execFile);
  async function worker() {
    for (const book of queue) {
      // Release PDF.js native font and image caches when each book finishes.
      await run(process.execPath,[__filename,'--data-dir',root,'--book',book.bookId]);
      pages+=book.pageCount;
      console.log('已完成 '+(++completed)+'/'+books.length+' 份，'+pages+' 页');
    }
  }
  const results=await Promise.allSettled(Array.from({length:Math.min(workers,books.length)},worker));
  for (const result of results) if (result.status==='rejected') throw result.reason;
}

async function prepareFamilyPapers(root) {
  const {PostStore}=require('../core/post-store.cjs');
  const {UUID_PATTERN}=require('../core/training-store.cjs');
  const {PdfService}=require('../lib/pdf.cjs');
  const {preparePaper}=require('../lib/prepared-papers.cjs');
  const tenants=path.join(root,'tenants');
  const entries=await fs.readdir(tenants,{withFileTypes:true}).catch(error=>{
    if(error.code==='ENOENT')return [];
    throw error;
  });
  const pdf=new PdfService();
  let count=0;
  try {
    for(const entry of entries.filter(entry=>entry.isDirectory() && UUID_PATTERN.test(entry.name))){
      const family=path.join(tenants,entry.name);
      const store=new PostStore(path.join(family,'library','posts'));
      for(const record of await store.listPosts('post')){
        await preparePaper(path.join(family,'config','prepared-papers-v1'),store,record,pdf);
        count++;
      }
    }
  } finally {await pdf.close();}
  console.log('已准备家庭固定试卷 '+count+' 份');
}

function preparePrimaryMaterials(root) {
  const db = catalog.openIndex(root, true);
  try { return require('../lib/primary-material-index.cjs').preparePrimaryMaterials(db, catalog.normalize); }
  finally { db.close(); }
}

if (require.main===module) (async()=>{
  const {values}=parseArgs({options:{'data-dir':{type:'string'},book:{type:'string'},workers:{type:'string',default:'2'},'index-only':{type:'boolean'}}});
  if (!values['data-dir']) throw new Error('请指定 --data-dir');
  const root = path.resolve(values['data-dir']);
  if (values.book) return prepareBook(root,values.book);
  if (values['index-only']) return console.table(preparePrimaryMaterials(root));
  const workers = Number(values.workers);
  if (!Number.isSafeInteger(workers) || workers<1) throw new Error('--workers 必须是正整数');
  await prepareLibrary(root,workers);
  console.table(preparePrimaryMaterials(root));
  await prepareFamilyPapers(root);
})().catch(error=>{console.error(error.message);process.exitCode=1;});

module.exports={prepareBook,prepareFamilyPapers,preparePrimaryMaterials};
