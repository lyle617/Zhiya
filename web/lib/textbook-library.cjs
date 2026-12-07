const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');
const checkedPages = require('./textbook-annotations.cjs');
const questions = require('./textbook-questions.cjs');

const directoryFor = root => path.join(root, 'config', 'textbook-library');
const ID = /^[0-9a-f]{64}$/;
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '');

function openIndex(root, write = false) {
  const directory = directoryFor(root);
  const file = path.join(directory, 'catalog.sqlite');
  if (write) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  else if (!fs.existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: !write });
  db.exec('PRAGMA busy_timeout=15000');
  if (write) db.exec(`
    PRAGMA journal_mode=WAL;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS books(bookId TEXT PRIMARY KEY, title TEXT NOT NULL, subject TEXT NOT NULL,
      grade INTEGER NOT NULL, term TEXT NOT NULL, edition TEXT NOT NULL, kind TEXT NOT NULL, pageCount INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS copies(source TEXT NOT NULL, file TEXT NOT NULL, bookId TEXT NOT NULL REFERENCES books,
      PRIMARY KEY(source,file,bookId));
    CREATE TABLE IF NOT EXISTS pages(bookId TEXT NOT NULL REFERENCES books, pdfPage INTEGER NOT NULL, text TEXT NOT NULL,
      compact TEXT NOT NULL, textSource TEXT NOT NULL, ocrTried INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(bookId,pdfPage));
    CREATE TABLE IF NOT EXISTS annotations(bookId TEXT NOT NULL, pdfPage INTEGER NOT NULL, unit TEXT NOT NULL,
      printedPage TEXT NOT NULL, topicId TEXT NOT NULL, answerBook TEXT, answerPage INTEGER,
      PRIMARY KEY(bookId,pdfPage,topicId),
      FOREIGN KEY(bookId,pdfPage) REFERENCES pages, FOREIGN KEY(answerBook,answerPage) REFERENCES pages);
    CREATE INDEX IF NOT EXISTS pages_ocr ON pages(textSource,ocrTried,bookId,pdfPage);
    CREATE TABLE IF NOT EXISTS page_images(hash TEXT NOT NULL, bookId TEXT NOT NULL, pdfPage INTEGER NOT NULL,
      PRIMARY KEY(hash,bookId,pdfPage), FOREIGN KEY(bookId,pdfPage) REFERENCES pages);
    ${questions.schema}
    COMMIT;
  `);
  return db;
}

async function openDocument(file) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const base = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const resource = folder => path.join(base, folder) + path.sep;
  return getDocument({ url: pathToFileURL(file).href, isEvalSupported: false, enableXfa: false, verbosity: 0,
    useWorkerFetch: false, cMapUrl: resource('cmaps'), cMapPacked: true, standardFontDataUrl: resource('standard_fonts'),
    wasmUrl: resource('wasm'), iccUrl: resource('iccs') });
}

function read(root, empty, run) {
  const db = openIndex(root);
  if (!db) return empty;
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='books'").get()) return empty;
    return run(db);
  } finally { db.close(); }
}

function filterBooks(filters) {
  const terms = [], params = [];
  for (const field of ['subject', 'grade', 'kind', 'bookId', 'term', 'edition']) {
    if (filters[field] == null || filters[field] === '') continue;
    terms.push('b.' + field + ' = ?');
    params.push(field === 'grade' ? Number(filters[field]) : String(filters[field]));
  }
  return { terms, params };
}

const bounds = f => [Math.min(500, Math.max(1, Math.trunc(Number(f.limit)) || 30)),
  Math.max(0, Math.trunc(Number(f.offset)) || 0)];
const where = terms => terms.length ? ' WHERE ' + terms.join(' AND ') : '';
const byKind = "CASE b.kind WHEN 'textbook' THEN 0 WHEN 'workbook' THEN 1 WHEN 'reference' THEN 2 WHEN 'assessment' THEN 3 ELSE 4 END";

function listBooks(root, filters = {}) {
  return read(root, [], db => {
    const {terms,params} = filterBooks(filters);
    if (filters.q) {
      terms.push('instr(lower(b.title || b.edition),lower(?)) > 0');
      params.push(String(filters.q).trim().slice(0,200));
    }
    return db.prepare('SELECT b.*, (SELECT count(*) FROM copies c WHERE c.bookId=b.bookId) AS copies FROM books b'
      + where(terms) + ' ORDER BY b.subject,b.grade,b.term,' + byKind + ',b.title,b.bookId LIMIT ? OFFSET ?')
      .all(...params,...bounds(filters));
  });
}

function annotate(db, rows) {
  const get = db.prepare('SELECT * FROM annotations WHERE bookId=? AND pdfPage=? ORDER BY topicId');
  return rows.map(row => {
    const entries = get.all(row.bookId,row.pdfPage);
    if (!entries.length) return row;
    const first = entries[0];
    return { ...row, unit:first.unit, printedPage:first.printedPage, topicIds:entries.map(e=>e.topicId),
      ...(first.answerBook ? {answerRef:{bookId:first.answerBook,pdfPage:first.answerPage}} : {}) };
  });
}

function searchPages(root, filters = {}) {
  return read(root, [], db => {
    const {terms,params} = filterBooks(filters);
    if (filters.pdfPage != null) {
      terms.push('p.pdfPage = ?');
      params.push(Number(filters.pdfPage));
    }
    for (const [key,value] of [['q',filters.q],['topic',filters.topic]]) {
      if (value == null || value === '') continue;
      const topic = typeof value === 'object' ? value : {id:String(value),name:String(value)};
      let name = topic.name || topic.id;
      if (key === 'topic' && /^cnm_/.test(topic.id)) {
        try { name = require('../core/taxonomy.cjs').getTopic(topic.id).name; }
        catch { return []; }
      }
      const needle = normalize(name).slice(0,300);
      if (!needle) return [];
      terms.push('(instr(p.compact,?)>0 OR EXISTS (SELECT 1 FROM annotations a WHERE a.bookId=p.bookId AND a.pdfPage=p.pdfPage AND (a.topicId=? OR instr(a.unit,?)>0)))');
      params.push(needle,String(topic.id || ''),needle);
    }
    const rows = db.prepare('SELECT b.*,p.pdfPage,p.text,p.textSource FROM pages p JOIN books b ON b.bookId=p.bookId'
      + where(terms) + ' ORDER BY ' + byKind + ',b.grade,b.subject,b.title,b.bookId,p.pdfPage LIMIT ? OFFSET ?')
      .all(...params,...bounds(filters));
    return annotate(db,rows);
  });
}

function getPage(root, bookId, pdfPage) {
  if (!ID.test(String(bookId)) || !Number.isSafeInteger(Number(pdfPage)) || Number(pdfPage)<1) return null;
  return searchPages(root, { bookId, pdfPage:Number(pdfPage), limit:1 })[0] || null;
}

function getPageByImageHash(root, hash) {
  if (typeof hash !== 'string' || !ID.test(hash)) return null;
  return read(root,null,db => {
    const matches = new Map();
    for (const [bookId,pdfPage,,,,imageHash] of checkedPages) {
      if (hash === imageHash) matches.set(bookId + '/' + pdfPage,{bookId,pdfPage});
    }
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='page_images'").get()) {
      for (const ref of db.prepare('SELECT bookId,pdfPage FROM page_images WHERE hash=? LIMIT 2').all(hash)) {
        matches.set(ref.bookId + '/' + ref.pdfPage,ref);
      }
    }
    if (matches.size !== 1) return null;
    const [{bookId,pdfPage}] = matches.values();
    return getPage(root,bookId,pdfPage);
  });
}

const verifiedFiles = new Map();
const activeRenders = new Map();

async function verifiedPdf(file, bookId) {
  const stat = await fs.promises.lstat(file,{bigint:true});
  const version = [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
  if (!stat.isFile()) throw Object.assign(new Error('教材 PDF 存储无效'),{code:'EBOOKHASH'});
  if (verifiedFiles.get(file) !== version) {
    const digest = createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
    if (digest.digest('hex') !== bookId) throw Object.assign(new Error('教材 PDF 校验失败，请重新导入原文件'),{code:'EBOOKHASH'});
    verifiedFiles.set(file,version);
  }
}

async function pagePng(doc, number) {
  const page = await doc.getPage(number);
  const original = page.getViewport({scale:1});
  const viewport = page.getViewport({scale:1450/Math.max(original.width,original.height)});
  const canvas = doc.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
  try {
    await page.render({canvasContext:canvas.context, viewport, background:'white'}).promise;
    return canvas.canvas.toBuffer('image/png');
  } finally {
    doc.canvasFactory.destroy(canvas);
    page.cleanup();
  }
}

function rememberImage(db, bytes, bookId, pdfPage) {
  const hash = createHash('sha256').update(bytes).digest('hex');
  db.prepare('INSERT OR IGNORE INTO page_images VALUES(?,?,?)').run(hash,bookId,pdfPage);
}

async function renderOriginal(root, bookId, pdfPage) {
  const file = path.join(directoryFor(root), 'books', bookId + '.pdf');
  await verifiedPdf(file,bookId);
  const task = await openDocument(file);
  try {
    const bytes = await pagePng(await task.promise,pdfPage);
    const db = openIndex(root,true);
    try { rememberImage(db,bytes,bookId,pdfPage); }
    finally { db.close(); }
    return bytes;
  } finally { await task.destroy(); }
}

function preparedFile(root, bookId, number) {
  return path.join(directoryFor(root),'prepared-pages-v1',bookId,number+'.png');
}

async function preparedPage(root, bookId, number) {
  let bytes;
  try { bytes = await fs.promises.readFile(preparedFile(root,bookId,number)); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (!read(root,null,db=>db.prepare('SELECT 1 FROM page_images WHERE hash=? AND bookId=? AND pdfPage=?').get(hash,bookId,number))) {
    throw new Error('预处理页图校验失败，请重新运行本地预处理');
  }
  return bytes;
}

async function renderPage(root, bookId, pdfPage, queue) {
  if (!getPage(root, bookId, pdfPage)) return null;
  const number = Number(pdfPage);
  const key = path.join(directoryFor(root),bookId,String(number));
  if (activeRenders.has(key)) return activeRenders.get(key);
  const job = (async () => {
    const prepared = await preparedPage(root,bookId,number);
    if (prepared) return prepared;
    return (queue || require('./pdf.cjs').standaloneQueue()).run(()=>renderOriginal(root,bookId,number));
  })().finally(()=>activeRenders.delete(key));
  activeRenders.set(key,job);
  return job;
}

function libraryStats(root) {
  const empty = {books:0,copies:0,pages:0,textPages:0,ocrPages:0,imagePages:0,answerLinks:0};
  return read(root,empty,db => db.prepare(`SELECT
    (SELECT count(*) FROM books) books,(SELECT count(*) FROM copies) copies,count(*) pages,
    count(*) FILTER (WHERE textSource='pdf') textPages,count(*) FILTER (WHERE textSource='ocr') ocrPages,
    count(*) FILTER (WHERE textSource='image') imagePages,
    (SELECT count(*) FROM annotations WHERE answerBook IS NOT NULL) answerLinks FROM pages`).get());
}

function preparedMaterialPages(root, topicId, edition) {
  return read(root, [], db => annotate(db,require('./primary-material-index.cjs').preparedMaterialPages(db, topicId, edition)));
}

module.exports = { listBooks, searchPages, getPage, getPageByImageHash, renderPage, libraryStats, directoryFor, normalize, openDocument, openIndex, verifiedPdf, pagePng, rememberImage, preparedFile, preparedMaterialPages,
  searchQuestions:questions.searchQuestions,getQuestion:questions.getQuestion };
