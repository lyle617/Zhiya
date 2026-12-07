const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const catalog = require('../lib/textbook-library.cjs');
const {importDirectory,recognizeScans,classify} = require('../scripts/import-textbook-library.cjs');
const checkedPages = require('../lib/textbook-annotations.cjs');

const {makePdf}=require('./pdf-fixture.cjs');

test('archive import preserves copies, both revisions, physical pages and conservative image attribution',async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'textbook-library-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  const archiveRoot = path.join(temp,'archive'), dataDir = path.join(temp,'data');
  const relative = '【PEP版】2年级英语课本上册.pdf';
  const file = path.join(archiveRoot,relative);
  const options = {archiveRoot,dataDir};
  await fs.mkdir(archiveRoot);
  assert.deepEqual(catalog.listBooks(dataDir),[]);
  await fs.writeFile(file,makePdf('Compare the shapes'));
  await fs.copyFile(file,path.join(archiveRoot,'【PEP版】2年级英语课本上册-123456789abc.pdf'));
  await fs.symlink(file,path.join(archiveRoot,'outside.pdf'));
  await Promise.all([importDirectory(options),importDirectory(options)]);
  const [book] = catalog.listBooks(dataDir,{subject:'英语',grade:2,edition:'PEP版',q:'课本'});
  assert.equal(book.copies,2);
  assert.equal(book.pageCount,2);
  const [page] = catalog.searchPages(dataDir,{bookId:book.bookId,q:'comparethe SHAPES'});
  assert.equal(page.pdfPage,2);
  assert.equal(page.textSource,'pdf');
  assert.equal(page.answerRef,undefined);
  assert.equal(catalog.getPage(dataDir,book.bookId,3),null);
  assert.equal(await catalog.renderPage(dataDir,'../secrets',1),null);
  const png = await catalog.renderPage(dataDir,book.bookId,1);
  assert.equal(png.subarray(1,4).toString(),'PNG');
  const hash = createHash('sha256').update(png).digest('hex');
  assert.equal(catalog.getPageByImageHash(dataDir,hash).bookId,book.bookId);
  await fs.writeFile(file,makePdf('Write your answer'));
  await importDirectory(options);
  assert.equal(catalog.libraryStats(dataDir).copies,3);
  assert.equal(catalog.libraryStats(dataDir).books,2);
  const [newPage] = catalog.searchPages(dataDir,{q:'your answer'});
  assert.notEqual(newPage.bookId,book.bookId);
  assert.deepEqual(await catalog.renderPage(dataDir,newPage.bookId,1),png);
  assert.equal(catalog.getPageByImageHash(dataDir,hash),null);
  const stored = path.join(catalog.directoryFor(dataDir),'books',newPage.bookId+'.pdf');
  await fs.writeFile(stored,'damaged content');
  await assert.rejects(catalog.renderPage(dataDir,newPage.bookId,2),/校验失败/);
  const stats = await importDirectory(options);
  assert.deepEqual(await fs.readFile(stored),makePdf('Write your answer'));
  assert.equal(stats.pages,4);
  assert.equal(stats.copies,3);
});

test('book classification retains answer collections and the archived English editions',()=>{
  assert.deepEqual(classify('英语/人教新起点/【人教版】二年级下册英语电子课本.pdf'),{
    subject:'英语',grade:2,term:'下',kind:'textbook',edition:'新起点',title:'【人教版】二年级下册英语电子课本'
  });
  assert.equal(classify('53天天练/2025春 数学 三年级上/答案 数学.pdf').edition,'2025春 53天天练');
  assert.equal(classify('53天天练/26秋数学五年级上/测评卷及答案.pdf').kind,'assessment');
  assert.equal(classify('53天天练/26秋数学五年级上/主书答案.pdf').kind,'answer');
});

test('a descriptive alias enriches the same book and a broken sibling does not prevent checked answer links',async t=>{
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'textbook-alias-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  const archiveRoot = path.join(temp,'batch'), dataDir = path.join(temp,'data');
  await fs.mkdir(archiveRoot);
  const workbook = makePdf('Practice example'), answer = makePdf('Answer example');
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const ref = [sha(workbook),2,'合成单元','1','fixture-topic',null,sha(answer),2];
  checkedPages.push(ref);
  t.after(()=>checkedPages.splice(checkedPages.indexOf(ref),1));
  await fs.writeFile(path.join(archiveRoot,'scan.pdf'),workbook);
  const options = {archiveRoot,dataDir};
  await importDirectory(options);
  await fs.writeFile(path.join(archiveRoot,'00-broken.pdf'),'not a PDF');
  await fs.writeFile(path.join(archiveRoot,'人教版二年级上册数学练习.pdf'),workbook);
  await fs.writeFile(path.join(archiveRoot,'配套答案.pdf'),answer);
  const stats = await importDirectory(options);
  assert.deepEqual(stats.errors.map(f=>f.file),['00-broken.pdf']);
  assert.ok(stats.errors[0].error);
  assert.equal(stats.books,2);
  assert.equal(stats.copies,3);
  const [book] = catalog.listBooks(dataDir,{subject:'数学',grade:2,term:'上',kind:'workbook',edition:'人教版'});
  assert.equal(book.bookId,sha(workbook));
  assert.equal(book.title,'人教版二年级上册数学练习');
  assert.deepEqual(catalog.getPage(dataDir,book.bookId,2).answerRef,{bookId:sha(answer),pdfPage:2});
});

test('a damaged original cannot supply OCR and reimport rebuilds its physical pages and derived index',async t=>{
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'textbook-repair-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  const archiveRoot = path.join(temp,'batch'), dataDir = path.join(temp,'data');
  await fs.mkdir(archiveRoot);
  await fs.writeFile(path.join(archiveRoot,'Original.pdf'),makePdf(''));
  await importDirectory({archiveRoot,dataDir});
  const [{bookId}] = catalog.listBooks(dataDir);
  const stored = path.join(catalog.directoryFor(dataDir),'books',bookId+'.pdf');
  await fs.writeFile(stored,makePdf('Foreign text to recognize'));
  if (process.platform === 'darwin') {
    await assert.rejects(recognizeScans({dataDir,limit:1}),/校验失败/);
    assert.equal(catalog.getPage(dataDir,bookId,2).textSource,'image');
  }
  const db = catalog.openIndex(dataDir,true);
  try {
    db.prepare('UPDATE books SET pageCount=3 WHERE bookId=?').run(bookId);
    db.prepare("UPDATE pages SET text='foreign',compact='foreign',textSource='ocr',ocrTried=1 WHERE bookId=? AND pdfPage=2").run(bookId);
    db.prepare("INSERT INTO pages VALUES(?,3,'foreign','foreign','ocr',1)").run(bookId);
    db.prepare('INSERT INTO page_images VALUES(?,?,3)').run('a'.repeat(64),bookId);
  } finally { db.close(); }
  const result = await importDirectory({archiveRoot,dataDir});
  assert.deepEqual(result.errors,[]);
  assert.equal(result.pages,2);
  assert.equal(result.ocrPages,0);
  assert.equal(catalog.getPage(dataDir,bookId,2).pageCount,2);
  assert.deepEqual(catalog.searchPages(dataDir,{q:'foreign'}),[]);
  assert.equal(catalog.getPageByImageHash(dataDir,'a'.repeat(64)),null);
  const repaired = catalog.openIndex(dataDir);
  try { assert.equal(repaired.prepare('SELECT ocrTried FROM pages WHERE bookId=? AND pdfPage=2').get(bookId).ocrTried,0); }
  finally { repaired.close(); }
});

test('prepared assessment pages survive relocation and bypass the online PDF queue',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'prepared-assessment-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const archiveRoot=path.join(tmp,'source'),root=path.join(tmp,'data'),moved=path.join(tmp,'moved');
  await fs.mkdir(archiveRoot);
  await fs.writeFile(path.join(archiveRoot,'固定试卷.pdf'),makePdf('Fixture assessment'));
  await importDirectory({archiveRoot,dataDir:root});
  const [book]=catalog.listBooks(root,{kind:'assessment'});
  const expected=await catalog.renderPage(root,book.bookId,1);
  const {prepareBook}=require('../scripts/prepare-library-pages.cjs');
  await prepareBook(root,book.bookId);
  await fs.rename(root,moved);
  const blocked={run(){throw new Error('unexpected on-demand rendering');}};
  assert.deepEqual(await catalog.renderPage(moved,book.bookId,1,blocked),expected);
  const file=catalog.preparedFile(moved,book.bookId,1);
  await fs.writeFile(file,'damaged');
  await assert.rejects(catalog.renderPage(moved,book.bookId,1,blocked),/校验失败/);
  await prepareBook(moved,book.bookId);
  assert.deepEqual(await catalog.renderPage(moved,book.bookId,1,blocked),expected);
});
