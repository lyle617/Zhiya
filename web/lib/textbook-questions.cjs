const path = require('node:path');
const seed = require('./textbook-question-seed.cjs');

const schema = `
  CREATE TABLE IF NOT EXISTS question_items(id INTEGER PRIMARY KEY,bookId TEXT NOT NULL,pdfPage INTEGER NOT NULL,
    itemNo TEXT NOT NULL,edition TEXT NOT NULL,version INTEGER NOT NULL,item TEXT NOT NULL,UNIQUE(bookId,pdfPage,itemNo));
  CREATE VIRTUAL TABLE IF NOT EXISTS question_fts USING fts5(tokens);
  CREATE TABLE IF NOT EXISTS question_topics(topicId TEXT NOT NULL,id INTEGER NOT NULL,PRIMARY KEY(topicId,id));`;

// unicode61 handles whitespace-delimited tokens. Write both single Han characters and
// adjacent pairs so short Chinese searches need no system tokenizer/dictionary.
function tokens(text,writing) {
  const parts = String(text || '').normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}]+/gu) || [];
  const words = new Set();
  for (const part of parts) {
    if (!/\p{Script=Han}/u.test(part)) { words.add(part); continue; }
    const chars = Array.from(part);
    if (writing || chars.length===1) for (const c of chars) words.add(c);
    for (let i=1;i<chars.length;i++) words.add(chars[i-1]+chars[i]);
  }
  return [...words];
}

async function syncQuestions(root,source=seed) {
  const {openIndex,directoryFor,verifiedPdf} = require('./textbook-library.cjs');
  const db = openIndex(root,true);
  try {
    const valid = new Set();
    for (const id of new Set(source.items.flatMap(item=>[item.bookId,item.answerRef?.bookId]).filter(Boolean))) {
      try {
        await verifiedPdf(path.join(directoryFor(root),'books',id+'.pdf'),id);
        valid.add(id);
      } catch(error) { if (!['ENOENT','EBOOKHASH'].includes(error.code)) throw error; }
    }
    const current = db.prepare('SELECT b.* FROM pages p JOIN books b USING(bookId) WHERE p.bookId=? AND p.pdfPage=? AND b.edition=?');
    function book(ref) { return valid.has(ref.bookId) && current.get(ref.bookId,ref.pdfPage,ref.edition); }
    const add = db.prepare('INSERT INTO question_items(bookId,pdfPage,itemNo,edition,version,item) VALUES(?,?,?,?,?,?)');
    const index = db.prepare('INSERT INTO question_fts(rowid,tokens) VALUES(?,?)');
    const topic = db.prepare('INSERT INTO question_topics VALUES(?,?)');
    let items=0,answerLinks=0;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DELETE FROM question_fts; DELETE FROM question_topics; DELETE FROM question_items;');
      for (const {answerRef,...sourceItem} of source.items) {
        const sourceBook = book(sourceItem);
        if (!sourceBook || !['textbook','workbook','assessment'].includes(sourceBook.kind)) continue;
        const item = {...sourceItem};
        const answerBook = answerRef && book(answerRef);
        if (answerBook?.kind==='answer' && answerBook.edition===sourceBook.edition && answerBook.subject===sourceBook.subject &&
            answerBook.grade===sourceBook.grade && answerBook.term===sourceBook.term) {
          item.answerRef=answerRef;
          answerLinks++;
        }
        const {lastInsertRowid:id} = add.run(item.bookId,item.pdfPage,item.itemNo,item.edition,source.version,JSON.stringify(item));
        index.run(id,tokens(item.stem,true).join(' '));
        for (const topicId of item.topicIds) topic.run(topicId,id);
        items++;
      }
      db.exec('COMMIT');
    } catch(error) { db.exec('ROLLBACK'); throw error; }
    return {version:source.version,items,answerLinks};
  } finally {db.close();}
}

function read(root,fallback,run) {
  const db = require('./textbook-library.cjs').openIndex(root);
  if (!db) return fallback;
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='question_items'").get()) return fallback;
    return run(db);
  } finally {db.close();}
}
const select = 'SELECT i.item,i.version,b.title,b.subject,b.grade,b.term,b.kind FROM question_items i JOIN books b ON b.bookId=i.bookId AND b.edition=i.edition JOIN pages p ON p.bookId=i.bookId AND p.pdfPage=i.pdfPage';
function unpack(row) {
  if (!row) return null;
  const {item,...metadata}=row;
  return {...JSON.parse(item),...metadata};
}
function getQuestion(root,bookId,pdfPage,itemNo) {
  return read(root,null,db=>unpack(db.prepare(select+' WHERE i.bookId=? AND i.pdfPage=? AND i.itemNo=?').get(bookId,pdfPage,String(itemNo))));
}
function searchQuestions(root,filters={}) {
  const words=tokens(String(filters.q || '').slice(0,600),false).slice(0,80);
  const topics=Array.isArray(filters.topicIds) ? filters.topicIds.slice(0,10).filter(t=>typeof t==='string') : [];
  const hits=[],params=[],where=[];
  if (words.length) {
    hits.push('SELECT rowid AS id,0 AS priority,rank AS score FROM question_fts WHERE question_fts MATCH ?');
    params.push(words.map(w=>'"'+w+'"').join(' OR '));
  }
  if (topics.length) {
    hits.push('SELECT id,1 AS priority,0 AS score FROM question_topics WHERE topicId IN ('+topics.map(()=>'?').join(',')+')');
    params.push(...topics);
  }
  if (!hits.length && !filters.bookId) return [];
  for (const [field,column] of [['bookId','i.bookId'],['pdfPage','i.pdfPage'],['grade','b.grade'],['term','b.term'],['subject','b.subject']]) {
    if (filters[field] != null && filters[field]!=='') {where.push(column+'=?');params.push(filters[field]);}
  }
  if (filters.edition) {
    where.push("(b.edition=? OR (b.kind<>'textbook' AND instr(' ' || b.edition || ' ',' ' || ? || ' ')>0))");
    params.push(filters.edition,filters.edition);
  }
  const cte = hits.length ? 'WITH hits AS ('+hits.join(' UNION ALL ')+') ' : '';
  const join = hits.length ? ' JOIN (SELECT id,MIN(priority) AS priority,MIN(score) AS score FROM hits GROUP BY id) h ON h.id=i.id' : '';
  const order = hits.length ? 'h.priority,h.score,' : '';
  const limit = Math.max(1,Math.min(5,Math.trunc(Number(filters.limit))||5));
  return read(root,[],db=>db.prepare(cte+select+join+(where.length?' WHERE '+where.join(' AND '):'')+
    ' ORDER BY '+order+'i.bookId,i.pdfPage,i.itemNo LIMIT ?').all(...params,limit).map(unpack));
}
module.exports = {schema,syncQuestions,getQuestion,searchQuestions};
