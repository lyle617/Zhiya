"""Build a private, replaceable SQLite audit pack. No model calls or user records."""
import ast
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from tempfile import TemporaryDirectory
import unicodedata

from books import build_books, squash
from fetch import CACHE, ROOT, TOOLS, BLOBS, fingerprint


def source(name):
    data=(CACHE/name).read_bytes()
    expected=BLOBS.get(name) or json.loads((TOOLS/'source-results.json').read_text())[name]['sha256']
    if fingerprint(data,expected)!=expected:
        raise ValueError(f'{name}: changed source')
    return data.decode('utf-8-sig')


def evaluate(text):
    text=unicodedata.normalize('NFKC',str(text)).replace(' ','').replace('×','*').replace('÷','/')
    text=re.sub(r'^x=','',text)
    if not re.fullmatch(r'[\d+*/().-]{1,128}',text):
        raise ValueError
    def visit(node):
        if isinstance(node,ast.Constant):
            return Fraction(ast.get_source_segment(text,node))
        if isinstance(node,ast.UnaryOp) and isinstance(node.op,ast.USub):
            return -visit(node.operand)
        if isinstance(node,ast.BinOp):
            a,b=visit(node.left),visit(node.right)
            if isinstance(node.op,ast.Add):
                return a+b
            if isinstance(node.op,ast.Sub):
                return a-b
            if isinstance(node.op,ast.Mult):
                return a*b
            if isinstance(node.op,ast.Div):
                return a/b
        raise ValueError
    return visit(ast.parse(text,mode='eval').body)


def check(q,stem,expression,answer):
    flags=[]
    if not stem.strip() or not answer:
        flags.append('缺字段')
    if re.search('如图|下图|图中|右图|左图|看图|图示',stem) and not q.get('figure'):
        flags.append('需查配图')
    if q.get('figure') or any(c.get('figure') for c in q.get('choices',[])):
        flags.append('需核实图形')
    if not expression:
        flags.append('无可验算式')
    elif not re.search(r'\d\s*[+*/×÷-]',expression):
        flags.append('常量或非常规算式')
    else:
        try:
            if evaluate(expression)!=evaluate(answer):
                flags.append('参考值冲突')
        except (ValueError,SyntaxError,ZeroDivisionError,OverflowError):
            flags.append('形式待核')
    return flags


def records():
    for q in json.loads(source('questions')):
        if re.fullmatch(r'cnm_p\d+',q['topicId']):
            yield 'taxonomy',q
    lines=source('math23').splitlines()
    if len(lines)%7:
        raise ValueError('incomplete Math23K')
    for i in range(0,len(lines),7):
        yield 'math23',json.loads('\n'.join(lines[i:i+7]))
    for split in ('train','valid','test'):
        if not (CACHE/split).exists():
            continue
        for line in source(split).splitlines():
            if line.strip():
                yield split,json.loads(line)


def questions(db,topics):
    db.executescript("""
    CREATE TABLE question(src TEXT,id TEXT,topic TEXT,stem TEXT,answer TEXT,expression TEXT,
      fingerprint TEXT,flags TEXT,disposition TEXT,raw TEXT,PRIMARY KEY(src,id));
    CREATE INDEX by_fingerprint ON question(fingerprint);
    CREATE TABLE holdout(id INT PRIMARY KEY,grade INT,prompt TEXT,gold TEXT,fingerprint TEXT);
    """)
    def key(text):
        content=re.sub(r'\s+','',unicodedata.normalize('NFKC',text))
        return hashlib.sha256(content.encode()).hexdigest()
    for i,line in enumerate(source('cmath').splitlines()):
        row=json.loads(line)
        db.execute('INSERT INTO holdout VALUES(?,?,?,?,?)',(i,row['grade'],row['input'],str(row['golden']),key(row['input'])))
    policy=json.loads((TOOLS/'question-pool-policy.json').read_text())
    exclusions=policy['versions'][policy['current']]
    for src,q in records():
        stem=q.get('prompt') or q.get('original_text') or ''
        answer=str(q.get('answer',q.get('ans',''))).strip()
        expr=str(q.get('verify') or q.get('equation') or '')
        flags=check(q,stem,expr,answer)
        topic=q.get('topicId')
        if src=='taxonomy' and q['id'] in exclusions:
            flags.append('有历史排除记录')
        if topic not in topics:
            flags.append('待定学段')
        if topic=='cnm_p039' and '又' in stem:
            flags.append('乘加需分层')
        if src in ('test','valid'):
            status='评测保留'
        elif any(f in flags for f in ['缺字段','参考值冲突','有历史排除记录']):
            status='隔离'
        elif flags:
            status='待复核'
        else:
            status='算式相符待审题意'
        db.execute('INSERT INTO question VALUES(?,?,?,?,?,?,?,?,?,?)',
                   (src,str(q['id']),topic,stem,answer,expr,key(stem),'|'.join(flags),status,json.dumps(q,ensure_ascii=False)))
    db.executescript("""
    CREATE TABLE repeats AS SELECT fingerprint,count(*) amount,count(distinct answer) variants
      FROM question GROUP BY fingerprint HAVING count(*)>1;
    CREATE UNIQUE INDEX duplicate_hash ON repeats(fingerprint);
    UPDATE question SET flags=flags||'|重复题干',disposition='隔离'
      WHERE fingerprint IN (SELECT fingerprint FROM repeats) AND src NOT IN ('valid','test');
    UPDATE question SET flags=flags||'|评测重叠',disposition='隔离'
      WHERE fingerprint IN (SELECT fingerprint FROM holdout UNION SELECT fingerprint FROM question WHERE src IN ('valid','test'))
      AND src NOT IN ('valid','test');
    CREATE VIEW topic_coverage AS SELECT l.key,l.title,l.pdf_page,l.status,count(q.id) AS total,
      sum(q.disposition='算式相符待审题意') AS arithmetic_candidates
      FROM lesson l LEFT JOIN question q ON q.topic=l.key
      WHERE l.basis='objective' GROUP BY l.book,l.key;
    """)


def enrich(db):
    db.executescript("""
    CREATE TABLE material(src TEXT,entry TEXT,body TEXT,PRIMARY KEY(src,entry));
    CREATE TABLE alignment(src TEXT,entry TEXT,book TEXT REFERENCES book,page INT,status TEXT,
      FOREIGN KEY(src,entry) REFERENCES material(src,entry), FOREIGN KEY(book,page) REFERENCES page(book,num));
    """)
    chinese=list(db.execute("SELECT book,num,text FROM page JOIN book ON id=book WHERE subject='语文' AND source!='quarantined'"))
    for poem in json.loads(source('poems')):
        db.execute("INSERT INTO material VALUES('poem',?,?)",(poem['id'],json.dumps(poem,ensure_ascii=False)))
        opening=squash(poem['lines'][0]['text'])
        for bid,n,text in chinese:
            norm=re.sub('[a-z]','',squash(text))
            if opening and opening in norm and squash(poem['title']) in norm:
                db.execute("INSERT INTO alignment VALUES('poem',?,?,?,'题名首句相符待核')",(poem['id'],bid,n))
    for unit in json.loads(source('english'))['units']:
        db.execute("INSERT INTO material VALUES('PEP',?,?)",(unit['id'],json.dumps(unit,ensure_ascii=False)))
        db.execute("INSERT INTO alignment VALUES('PEP',?,NULL,NULL,'课次错位，禁止用于闽教版')",(unit['id'],))
    data=json.loads(source('chinese'))
    book=db.execute("SELECT id FROM book WHERE subject='语文' AND grade=2 AND term='上' AND series='人教版'").fetchone()[0]
    for unit in data['index']:
        for chapter in unit['chapters']:
            key=chapter['id']
            title=chapter['name']
            record={'unit':unit['name'],**chapter}
            db.execute("INSERT INTO material VALUES('zh2a',?,?)",(key,json.dumps(record,ensure_ascii=False)))
            matches=db.execute('SELECT printed,pdf_page FROM lesson WHERE book=? AND title=?',(book,title)).fetchall()
            exact=[p for n,p in matches if n==chapter.get('page') and p]
            status='目录及正文候选' if len(exact)==1 else '页码或正文待核' if matches else '标题待核'
            db.execute("INSERT INTO alignment VALUES('zh2a',?,?,?,?)",(key,book,exact[0] if len(exact)==1 else None,status))
    db.executescript("""
    CREATE INDEX by_lesson ON lesson(book,section);
    CREATE VIRTUAL TABLE search USING fts5(book UNINDEXED,num UNINDEXED,text,tokenize='trigram');
    INSERT INTO search SELECT book,num,text FROM page WHERE source!='quarantined';
    CREATE TABLE word_index(word TEXT,book TEXT,num INTEGER,PRIMARY KEY(word,book,num));
    """)
    for bid,n,text in chinese:
        terms=set()
        for part in re.findall(r'[\u4e00-\u9fff]+',re.sub(r'[a-zA-Z\s]','',text)):
            terms.update(part)
            terms.update(part[i:i+2] for i in range(len(part)-1))
        db.executemany('INSERT INTO word_index VALUES(?,?,?)',((w,bid,n) for w in sorted(terms)))


def main():
    topics={t['id']:t for t in json.loads(source('topics')) if re.fullmatch('cnm_p[0-9]+',t['id'])}
    with TemporaryDirectory(dir=ROOT) as work:
        output=Path(work)/'content.sqlite'
        db=sqlite3.connect(output)
        db.execute('PRAGMA foreign_keys=ON')
        build_books(db,ROOT/'textbook-library',topics.values())
        questions(db,topics)
        enrich(db)
        db.commit()
        if db.execute('PRAGMA foreign_key_check').fetchall() or db.execute('PRAGMA integrity_check').fetchone()!=('ok',):
            raise ValueError('Invalid content database')
        for src,expected in [('taxonomy',1188),('math23',23162),('valid',5000),('test',5000),('train',200488)]:
            if src=='train' and not (CACHE/src).exists():
                continue
            if db.execute('SELECT count(*) FROM question WHERE src=?',(src,)).fetchone()[0]!=expected:
                raise ValueError('Unexpected row count: '+src)
        for sql in ('SELECT series,subject,count(*) FROM book GROUP BY series,subject',
                    'SELECT basis,status,count(*) FROM lesson GROUP BY basis,status',
                    'SELECT src,disposition,count(*) FROM question GROUP BY src,disposition'):
            print(db.execute(sql).fetchall())
        db.close()
        output.replace(ROOT/'content.sqlite')


if __name__=='__main__':
    main()
