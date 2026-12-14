"""Extract lesson candidates and check each against the same immutable edition."""
import hashlib
import json
import re
import sqlite3
from pathlib import Path
from collections import Counter
import unicodedata
import pymupdf

from fetch import M0


def squash(text):
    normalized = unicodedata.normalize('NFKC', text).lower()
    return re.sub(r'[^\u4e00-\u9fff0-9a-z]', '', normalized)


def textbook_pages(root, old, book):
    bid = book['bookId']
    file = M0/'materials/zh-g6-upper-candidate.pdf' if book.get('candidate') else root/'books'/(bid+'.pdf')
    if book.get('file'):
        file = M0/'materials'/book['file']
    if hashlib.sha256(file.read_bytes()).hexdigest()!=bid:
        raise ValueError(f'{bid}: PDF digest mismatch')
    pages = dict(old.execute('SELECT pdfPage,text FROM pages WHERE bookId=?',(bid,)))
    with pymupdf.open(file) as pdf:
        if pdf.page_count!=book['pageCount']:
            raise ValueError(f'{bid}: page count mismatch')
        for i, page in enumerate(pdf,1):
            extracted = page.get_text(sort=True)
            if len(squash(extracted)) >= 0.85*len(squash(pages.get(i,''))) and extracted.strip():
                yield i,extracted,'pdf'
            else:
                yield i,pages.get(i,''),'catalog'


def titles(book,pages,topics):
    grade,term=book['grade'],book['term']
    if book['subject']=='数学':
        for t in topics:
            if t['grade']==grade and t['semester']==term:
                chapter=t['chapter'].split()[-1]
                yield t['id'], t['name'], chapter, None, 'objective', t['description'], t.get('mastery_criteria',[])
        return
    seen=set()
    for p in range(2,len(pages)+1):
        text=unicodedata.normalize('NFKC',pages[p])
        mode='toc'
        if book['subject']=='语文':
            if book['grade'] in (4,5) and term=='上' and p>=4:
                mode='heading'
                matches=list(re.finditer(r'^\s*(\d{1,2})\s*[*°]?\s*([\u4e00-\u9fff]{2,13})\s+()',text[:50]))
            elif p>6:
                break
            else:
                pattern=r'(?<!\d)(\d{1,2})\s*[*＊]?\s*([\u4e00-\u9fffA-Za-z][^\d\n.·…]{0,23}?)(?:\s*[.·…]{2,}\s*|[ \t]{5,})(\d{1,3})'
                matches=list(re.finditer(pattern,text))
        elif book['edition']=='大同版':
            matches=list(re.finditer(r'^\s*Unit\s*(\d+)\s+(.{2,60}?)\s+Experience()',text,re.I|re.S))
        else:
            if p>9:
                break
            pattern=r'\bUnit\s*(\d{1,2})[.:\s]+([A-Za-z][A-Za-z\s,!?’\x27-]{1,62}?)(?:\s+(?:page\s*)?(\d{1,3})|(?=\s*(?:Unit|Revision|Recycle|\n|$)))'
            matches=list(re.finditer(pattern,text,re.I))
        for match in matches:
            n,title,printed=match.groups()
            title=' '.join(title.split()).strip()
            if (n,squash(title)) in seen or not title or not 1<=int(n)<=35:
                continue
            if book['subject']=='英语' and any(num==n for num,_ in seen):
                continue
            seen.add((n,squash(title)))
            key=str(len(seen))
            if book['subject']=='语文':
                goal='朗读并用自己的话说明《'+title+'》的主要内容'
                criteria=['从课文中指出依据','独立复述一处细节']
            else:
                goal='在 '+title+' 的情境中听懂并使用本课表达'
                criteria=['听辨目标词','换一个情境独立表达']
            yield key,title,n,int(printed) if printed else None,mode,goal,criteria


def build_books(db,root,topics):
    old=sqlite3.connect((root/'catalog.sqlite').resolve().as_uri()+'?mode=ro&immutable=1',uri=True)
    old.row_factory=sqlite3.Row
    catalog=json.loads((M0/'catalog.js').read_text().split('=',1)[1])
    db.executescript("""
    CREATE TABLE book(id TEXT PRIMARY KEY, subject TEXT, series TEXT, grade INT, term TEXT,
        pages INT, publisher_evidence TEXT, edition_evidence TEXT, audit TEXT);
    CREATE TABLE page(book TEXT REFERENCES book, num INT, text TEXT, source TEXT, PRIMARY KEY(book,num));
    CREATE TABLE lesson(book TEXT REFERENCES book, key TEXT, title TEXT, section TEXT, printed INT,
        pdf_page INT, basis TEXT, status TEXT, goal TEXT, criteria TEXT, PRIMARY KEY(book,key),
        FOREIGN KEY(book,pdf_page) REFERENCES page(book,num));
    CREATE TABLE lesson_review(book TEXT, key TEXT, reviewer TEXT, decision TEXT, notes TEXT,
        PRIMARY KEY(book,key,reviewer), FOREIGN KEY(book,key) REFERENCES lesson(book,key));
    """)
    for b in catalog:
        bid=b['bookId']
        content=list(textbook_pages(root,old,b))
        pages={p:t for p,t,_ in content}
        blocked=[p for p,t in pages.items() if re.search('免费下载|扫码.{0,5}观看|超便宜|微信扫码|公众号',re.sub(r'\s','',t))]
        for p in blocked:
            pages[p]=''
        front=''.join(pages[p] for p in range(1,5))
        front=re.sub(r'\s+','',front)
        publisher=next((p for p in ['福建教育出版社','人民教育出版社'] if p in front),'')
        revision=re.search(r'20\d\d年\d{1,2}月第[一二三四五六七八九十\d]+版',front)
        db.execute('INSERT INTO book VALUES(?,?,?,?,?,?,?,?,?)',(bid,b['subject'],b['edition'],b['grade'],b['term'],len(pages),publisher,revision[0] if revision else '','待核版次'))
        db.executemany('INSERT INTO page VALUES(?,?,?,?)',
                       [(bid,p,pages[p],'quarantined' if p in blocked else origin) for p,_,origin in content])
        compact={p:squash(t) for p,t in pages.items()}
        if b['subject']=='语文':
            compact={p:re.sub('[a-z]','',t) for p,t in compact.items()}
        candidates=list(titles(b,pages,topics))
        num_counts=Counter(x[2] for x in candidates if x[4]=='toc')
        for key,title,section,printed,basis,goal,criteria in candidates:
            needle=squash(title)
            hits=[p for p,t in compact.items() if p>=5 and needle and needle in t[:150] and '目录' not in t]
            if printed:
                hits=[p for p in hits if 0<=p-printed<=12]
            status='正文候选' if len(hits)==1 else '多页待定' if hits else '缺正文锚点'
            if basis=='heading':
                status='正文推断待核'
            if basis=='toc' and num_counts[section]>1:
                status='同序号待复核'
            if basis=='objective' and not hits:
                refs=old.execute('SELECT pdfPage FROM primary_material_pages WHERE bookId=? AND topicId=? ORDER BY rank DESC,pdfPage',(bid,key)).fetchall()
                hits=[r[0] for r in refs if pages.get(r[0])]
                if hits:
                    status='旧索引待复核'
            located=hits[0] if hits else None
            db.execute('INSERT INTO lesson VALUES(?,?,?,?,?,?,?,?,?,?)',
                       (bid,key,title,section,printed,located,basis,status,goal,json.dumps(criteria,ensure_ascii=False)))
        if not candidates:
            db.execute("UPDATE book SET audit='目录需人工切分' WHERE id=?",(bid,))
    old.close()
    return catalog
