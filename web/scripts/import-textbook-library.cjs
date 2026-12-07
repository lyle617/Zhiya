const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const {parseArgs,promisify} = require('node:util');
const {execFile} = require('node:child_process');
const os = require('node:os');
const run = promisify(execFile);
const {directoryFor,openIndex,openDocument,normalize,libraryStats,verifiedPdf} = require('../lib/textbook-library.cjs');
const checkedPages = require('../lib/textbook-annotations.cjs');
const {syncQuestions} = require('../lib/textbook-questions.cjs');

function applyAnnotations(db) {
  const known = db.prepare('SELECT 1 FROM pages WHERE bookId=? AND pdfPage=?');
  const save = db.prepare('INSERT OR REPLACE INTO annotations VALUES(?,?,?,?,?,?,?)');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [bookId,pdfPage,unit,printedPage,topicId,,answerId,answerPage] of checkedPages) {
      if (!known.get(bookId,pdfPage)) continue;
      const paired = answerId && known.get(answerId,answerPage);
      save.run(bookId,pdfPage,unit,printedPage,topicId,paired ? answerId : null,paired ? answerPage : null);
    }
    db.exec('COMMIT');
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}

async function* pdfFiles(root, relative = '') {
  const entries = await fsp.readdir(path.join(root,relative),{withFileTypes:true});
  for (const entry of entries.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'))) {
    const file = path.join(relative,entry.name);
    if (entry.isDirectory()) yield* pdfFiles(root,file);
    else if (entry.isFile() && /\.pdf$/i.test(file)) yield file;
  }
}

function classify(file) {
  const name = path.basename(file,path.extname(file)).replace(/-[0-9a-f]{12}$/i,'').trim();
  const context = name + '/' + path.basename(path.dirname(file));
  const series = /53天天练/.test(file);
  const gradeText = context.match(/([一二三四五六1-6])(?:年级|[上下](?:主书|册|高清|$))/)?.[1];
  const grade = Number(gradeText) || Math.max(0,' 一二三四五六'.indexOf(gradeText));
  const term = context.match(/[上下](?=册|主书)/)?.[0] || context.match(/年级([上下])/)?.[1] || '';
  const subject = file.match(/数学|语文|英语/)?.[0] || '其他';
  let edition = file.match(/PEP版|精通版|大同版|新起点/i)?.[0] || (/人教/.test(file) ? '人教版' : '');
  if (series) {
    const season = file.match(/(?:20)?(\d\d)([春秋])/);
    edition = (season ? '20' + season[1] + season[2] + ' ' : '') + '53天天练' + (/RJ|人教/i.test(context) ? ' 人教版' : '');
  }
  const kind = /试卷|测评卷/.test(name) ? 'assessment' : /答案/.test(name) ? 'answer'
    : /卡片|卡|口诀表|课堂笔记/.test(name) ? 'reference' : series || /练习|训练|主书/.test(name) ? 'workbook'
    : /课本|教材/.test(file) ? 'textbook' : 'reference';
  const title = series ? '53天天练 ' + subject + ' ' + (grade || '') + '年级' + term + '册 · ' + name : name;
  return {title,subject,grade,term,edition,kind};
}

function refineMetadata(current, candidate) {
  const result = {...current};
  for (const field of ['subject','grade','term','edition','kind']) {
    const unknown = !current[field] || field === 'subject' && current.subject === '其他' ||
      field === 'kind' && current.kind === 'reference' && !/卡片|口诀表|课堂笔记/.test(current.title);
    if (unknown && candidate[field]) result[field] = candidate[field];
  }
  if (Object.keys(candidate).some(field => result[field] !== current[field])) result.title = candidate.title;
  return result;
}

// Process a bounded batch, distributed across books. A second run resumes the remaining pages.
async function recognizeScans({dataDir,limit=200,concurrency=3,onProgress}) {
  if (process.platform !== 'darwin') throw new Error('本地中文 OCR 当前需要 macOS Vision');
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('OCR 页数必须为正整数');
  const db = openIndex(dataDir,true);
  const temporary = await fsp.mkdtemp(path.join(os.tmpdir(),'textbook-ocr-'));
  try {
    applyAnnotations(db);
    const pending = db.prepare(`WITH candidates AS (
      SELECT p.bookId,p.pdfPage,b.grade,b.kind,
        ROW_NUMBER() OVER (PARTITION BY p.bookId ORDER BY
          CASE WHEN EXISTS (SELECT 1 FROM annotations a WHERE a.bookId=p.bookId AND a.pdfPage=p.pdfPage) THEN 0
          WHEN p.pdfPage BETWEEN 6 AND 12 THEN 1 ELSE 2 END,p.pdfPage) AS ordinal
      FROM pages p JOIN books b ON b.bookId=p.bookId WHERE p.textSource='image' AND p.ocrTried=0)
      SELECT bookId,pdfPage FROM candidates ORDER BY ordinal, CASE WHEN grade=2 THEN 0 ELSE 1 END,grade,kind,bookId LIMIT ?`).all(limit);
    if (!pending.length) return libraryStats(dataDir);
    const binary = path.join(temporary,'recognize');
    await run('swiftc',['-O',path.join(__dirname,'textbook-ocr.swift'),'-o',binary],{timeout:180000});
    const groups = new Map();
    for (const row of pending) {
      if (!groups.has(row.bookId)) groups.set(row.bookId,[]);
      groups.get(row.bookId).push(row.pdfPage);
    }
    const jobs = [...groups];
    const update = db.prepare(`UPDATE pages SET text=?,compact=?,textSource=?,ocrTried=1
      WHERE bookId=? AND pdfPage=? AND textSource='image' AND ocrTried=0`);
    async function worker() {
      while (jobs.length) {
        const [bookId,numbers] = jobs.shift();
        const file = path.join(directoryFor(dataDir),'books',bookId+'.pdf');
        const snapshot = path.join(directoryFor(dataDir),'books','.'+randomUUID()+'.ocr');
        try {
          await fsp.copyFile(file,snapshot,fs.constants.COPYFILE_FICLONE);
          if (await hashFile(snapshot)!==bookId) throw new Error('OCR 教材原件校验失败：'+bookId);
          for (let start=0;start<numbers.length;start+=8) {
            const pages = numbers.slice(start,start+8);
            await recognizePages(snapshot,bookId,pages);
          }
        } finally { await fsp.rm(snapshot,{force:true}); }
      }
    }
    async function recognizePages(snapshot,bookId,pages) {
        const result = await run(binary,[snapshot,...pages.map(String)],{timeout:240000,maxBuffer:16*1024*1024});
        const records = result.stdout.trim().split('\n').map(line=>JSON.parse(line));
        if (records.length !== pages.length || records.some((r,i)=>r.pdfPage!==pages[i] || typeof r.text!=='string'))
          throw new Error('OCR 返回的物理页码不一致');
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const record of records) {
            const text = record.text.slice(0,48000), compact = normalize(text);
            update.run(text,compact,compact ? 'ocr' : 'image',bookId,record.pdfPage);
          }
          db.exec('COMMIT');
        } catch(error) { db.exec('ROLLBACK'); throw error; }
        onProgress?.({bookId,pages});
    }
    const workers = await Promise.allSettled(Array.from({length:Math.max(1,Math.min(6,concurrency))},worker));
    const failed = workers.find(w=>w.status==='rejected');
    if (failed) throw failed.reason;
  } finally { db.close(); await fsp.rm(temporary,{recursive:true,force:true}); }
  return libraryStats(dataDir);
}

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function extract(file) {
  const task = await openDocument(file);
  try {
    const doc = await task.promise;
    const pages = [];
    for (let number=1; number<=doc.numPages; number++) {
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.map(item=>item.str ? item.str + (item.hasEOL ? '\n':' ') : '').join('')
        .replace(/\x00/g,'').trim().slice(0,48000);
      pages.push(text);
      page.cleanup();
    }
    return pages;
  } finally { await task.destroy(); }
}

async function importDirectory({archiveRoot,dataDir,sourceName,onProgress}) {
  const root = await fsp.realpath(archiveRoot), source = sourceName || path.basename(root);
  const directory = path.join(directoryFor(dataDir),'books');
  await fsp.mkdir(directory,{recursive:true,mode:0o700});
  const db = openIndex(dataDir,true);
  const errors = [];
  try {
    const insertBook = db.prepare('INSERT OR IGNORE INTO books VALUES(?,?,?,?,?,?,?,?)');
    const insertPage = db.prepare(`INSERT INTO pages(bookId,pdfPage,text,compact,textSource) VALUES(?,?,?,?,?)
      ON CONFLICT(bookId,pdfPage) DO UPDATE SET text=excluded.text,compact=excluded.compact,
      textSource=excluded.textSource,ocrTried=0`);
    const insertCopy = db.prepare('INSERT OR IGNORE INTO copies VALUES(?,?,?)');
    const known = db.prepare('SELECT * FROM books WHERE bookId=?');
    const setMetadata = db.prepare('UPDATE books SET title=?,subject=?,grade=?,term=?,edition=?,kind=? WHERE bookId=?');
    for await (const relative of pdfFiles(root)) {
      const input = path.join(root,relative), temp = path.join(directory,'.'+randomUUID()+'.part');
      try {
        // Snapshot before hashing; concurrent importers only publish complete immutable files.
        await fsp.copyFile(input,temp,fs.constants.COPYFILE_FICLONE);
        await fsp.chmod(temp,0o600);
        const id = await hashFile(temp), file = path.join(directory,id+'.pdf');
        const isNew = !known.get(id);
        let repair = false;
        try { await verifiedPdf(file,id); }
        catch(error) {
          if (!['EBOOKHASH','ENOENT'].includes(error.code)) throw error;
          repair = !isNew || error.code === 'EBOOKHASH';
        }
        const pages = isNew || repair ? await extract(temp) : [];
        const meta = classify(relative);
        db.exec('BEGIN IMMEDIATE');
        try {
          const previous = known.get(id);
          if (!previous) {
            insertBook.run(id,meta.title,meta.subject,meta.grade,meta.term,meta.edition,meta.kind,pages.length);
          } else {
            const merged = refineMetadata(previous,meta);
            setMetadata.run(merged.title,merged.subject,merged.grade,merged.term,merged.edition,merged.kind,id);
          }
          if (!previous || repair) {
            if (repair) {
              db.prepare('UPDATE books SET pageCount=? WHERE bookId=?').run(pages.length,id);
              db.prepare('DELETE FROM page_images WHERE bookId=?').run(id);
              db.prepare('DELETE FROM annotations WHERE bookId=? AND pdfPage NOT BETWEEN 1 AND ?').run(id,pages.length);
              db.prepare('UPDATE annotations SET answerBook=NULL,answerPage=NULL WHERE answerBook=? AND answerPage NOT BETWEEN 1 AND ?').run(id,pages.length);
              db.prepare('DELETE FROM pages WHERE bookId=? AND pdfPage NOT BETWEEN 1 AND ?').run(id,pages.length);
            }
            pages.forEach((text,i) => {
              const compact = normalize(text);
              const readable = compact.replace(/[^\p{L}\p{N}]/gu,'').length >= 6;
              insertPage.run(id,i+1,text,compact,readable ? 'pdf' : 'image');
            });
          }
          if (isNew && !repair) {
            try { fs.linkSync(temp,file); } catch(error) { if (error.code!=='EEXIST') throw error; }
          }
          insertCopy.run(source,relative,id);
          db.exec('COMMIT');
        } catch(error) { db.exec('ROLLBACK'); throw error; }
        // If interrupted before replacement, the next run still sees the bad file and retries.
        if (repair) await fsp.rename(temp,file);
        onProgress?.({file:relative,bookId:id,newBook:isNew,pages:pages.length});
      } catch(error) {
        const failure = {file:relative,error:error.message};
        errors.push(failure);
        onProgress?.(failure);
      } finally { await fsp.rm(temp,{force:true}); }
    }
    applyAnnotations(db);
  } finally { db.close(); }
  const questions = await syncQuestions(dataDir);
  return {...libraryStats(dataDir),questions,errors};
}

if (require.main === module) (async()=>{
  const {values} = parseArgs({options:{'archive-root':{type:'string'},'data-dir':{type:'string'},'source-name':{type:'string'},
    'ocr-pages':{type:'string'},'ocr-workers':{type:'string'},'index-questions':{type:'boolean'}}});
  if (!values['data-dir'] || !values['archive-root'] && !values['ocr-pages'] && !values['index-questions']) throw new Error('请提供 --data-dir 并指定 --archive-root、--ocr-pages 或 --index-questions');
  const options = {dataDir:values['data-dir'],onProgress:entry=>console.error(JSON.stringify(entry))};
  const imported = values['archive-root'] && await importDirectory({...options,archiveRoot:values['archive-root'],sourceName:values['source-name']});
  const errors = imported?.errors || [];
  const questions = imported?.questions || (values['index-questions'] ? await syncQuestions(options.dataDir) : undefined);
  if (values['ocr-pages']) await recognizeScans({...options,limit:Number(values['ocr-pages']),concurrency:Number(values['ocr-workers']||3)});
  console.log(JSON.stringify({...libraryStats(options.dataDir),questions,errors}));
  if (errors.length) process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});

module.exports = {importDirectory,recognizeScans,classify};
