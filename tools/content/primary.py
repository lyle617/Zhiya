"""Assemble the private grade 1–2 resource reader from pinned local evidence."""
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import json
import re
import sqlite3
import unicodedata

from PIL import Image
from books import squash
from primary_math import UNITS, practice
from fetch import ROOT, CACHE, TOOLS, fingerprint

ZH = {
    '1上': ('zh1a','62e9fe6623a654267c4dabc6c1a88893b6775e42',4),
    '1下': ('zh1b','8ff0b2a42edc9b4b63fea1dc821599ee2514b2f9',3),
    '2上': ('chinese','aa819426347413097b65025b5c24f81bf98fe6a6',4),
    '2下': ('zh2b','958da6a6fefea267e50aab912fa9df2a2eda686a',5),
}
OUT=ROOT/'primary'
LABELS={'识字':'literacy','阅读':'reading','汉语拼音':'pinyin','课文':'reading'}
PAGES={'识字表':'recognition','写字表':'writing','词语表':'words'}


def pdf_page(number, offset):
    physical=number+offset
    return physical+int(physical>=11)


def canonical(text):
    return re.sub('[a-z]','',squash(text))


def chinese(code, pages, issues):
    name,sha,offset=ZH[code]
    data=(CACHE/name).read_bytes()
    if fingerprint(data,sha)!=sha:
        raise ValueError(name)
    source=json.loads(data)
    entries=[]
    lookup={}
    appendix={}
    for unit in source['index']:
        for row in unit['chapters']:
            start=pdf_page(row['page'],offset)
            title=row['name']
            cid=row['id']
            content=pages[start]
            found=canonical(title) in canonical(content) if canonical(title) else squash(title) in squash(content)
            foot=re.search(r'(\d{1,3})\s*$',content)
            number_match=bool(foot and int(foot[1])==row['page'])
            status='标题匹配' if found else '页码匹配' if number_match else '按目录定位'
            entry=dict(key=cid,title=title,section=unit['name'],start=start,printed=row['page'],
                       status=status,recognition=[],writing=[],words=[])
            entries.append(entry)
            if not found:
                issues.append((code+'语文',title,start,status))
            if title in PAGES:
                appendix[PAGES[title]]=start
            key=re.search(r'-(reading|pinyin|literacy)-(\d+)$',cid)
            if key:
                lookup[key[1],int(key[2])]=entry
            if title.startswith('语文园地'):
                lookup[title]=entry
    if entries!=sorted(entries,key=lambda x:x['start']):
        raise ValueError(f'{code} unexpected TOC order')
    # A chapter reference in the public JSON can mean a later occurrence.
    # Use the printed appendix labels to determine where a word is taught.
    for item in source['contents'][-1]['chapters']:
        field=PAGES.get(item['name'])
        if not field:
            continue
        valid={t['zh'] for t in item['text']}
        first=appendix[field]
        end=min([n for n in appendix.values() if n>first]+[{'1上':114,'1下':124,'2上':124,'2下':129}[code]])
        current=None
        category=None
        hits=0
        for p in range(first,end):
            for line in pages[p].splitlines():
                if '①' in line and '生字' in line:
                    continue
                if '共' in line and re.search(r'共\s*\d+',line):
                    line=line.split('共')[0]
                clean=re.sub(r'[^\u4e00-\u9fff\d\s]','',line).strip()
                if not clean or clean.isdigit():
                    continue
                if code=='1上' and field=='writing':
                    continue
                for part in re.split(r'(语文园地[一二三四五六七八]|汉语拼音|识字表|写字表|词语表|识字|阅读|课文|\d+)',clean):
                    part=part.strip()
                    if not part or part in PAGES:
                        continue
                    if part in LABELS:
                        current=None
                        category=LABELS[part]
                    elif part.startswith('语文园地'):
                        current=lookup.get(part)
                    elif part.isdigit():
                        current=lookup.get((category,int(part)))
                    elif current:
                        tokens=part.split() if field=='words' else list(''.join(part.split()))
                        for token in tokens:
                            if token in valid and token not in current[field]:
                                current[field].append(token)
                                hits+=1
        if code=='1上' and field=='writing':
            # Two parallel columns; rows alternate lesson numbers in extraction order.
            mapping={'literacy':{2:'一二三上',3:'口耳目手',4:'日火田禾',5:'云雨虫山水',6:'力男土木心',7:'尺本刀不少',8:'中五风立正'},
                     'reading':{1:'了子大人',2:'可叶东西',3:'竹马牙用几',4:'四小鸟是天',5:'月儿头里见',6:'在我左右',7:'和也又才',8:'比巴长公',9:'只多办石出',10:'来半你有'}}
            for kind,sections in mapping.items():
                for number,chars in sections.items():
                    if chars in canonical(pages[first]):
                        lookup[kind,number][field]=list(chars)
                        hits+=len(chars)
            for index,chars in enumerate(['六七八十','九王','午下','个去','女开关先','工厂门卫','爸妈','牛羊爪白']):
                if chars in canonical(pages[first]):
                    lookup['语文园地'+'一二三四五六七八'[index]][field]=list(chars)
                    hits+=len(chars)
        if code=='2上' and field=='writing':
            # Visually checked against the printed writing list on p.113.
            for number,chars in enumerate(['两条哪宽那短孩成','升连起海洋许作办法','如已经别轻发胆肚更识'],1):
                lookup['reading',number][field]=list(chars)
        if code=='1下' and field=='writing':
            lookup['reading',11][field]=list('玩眼泪它贝气')
            lookup['reading',15][field]=list('灯车站课坐老师')
        hits=sum(len(e[field]) for e in entries)
        if field=='writing' and hits!={'1上':100,'1下':200,'2上':250,'2下':250}[code]:
            raise ValueError(f'{code} 写字表数量与原件不符')
        issues.append((code+'语文',item['name'],first,f'按课定位 {hits} 项，外部表 {len(item["text"])} 条（含表尾等候选）'))
    for e in entries:
        if e['key'].startswith('appendix-'):
            continue
        for kind in PAGES.values():
            if len(e[kind])>32:
                raise ValueError((code,e['key'],kind,'check appendix boundaries'))
    return entries


def math(code,pages,book,db,issues):
    units=[]
    offset=5 if code=='2下' else 4
    for number,title,prompt,examples in UNITS[code]:
        start=pdf_page(number,offset)
        matched=squash(title) in squash(pages[start])
        status='标题匹配' if matched else '按目录定位'
        if not matched:
            issues.append((code+'数学',title,start,status))
        unit=dict(key=f'm{number}',title=title,start=start,printed=number,section='教材目录',
                  status=status,prompt=prompt,practice=practice(examples),topics=[])
        for k,t,goal in db.execute('SELECT key,title,goal FROM lesson WHERE book=? AND section=? ORDER BY key',(book,title)):
            unit['topics'].append(dict(key=k,title=t,goal=goal))
        units.append(unit)
    mapped={t['key'] for u in units for t in u['topics']}
    for key,title in db.execute('SELECT key,title FROM lesson WHERE book=?',(book,)):
        if key not in mapped:
            issues.append((code+'数学',title,'',key+' 的来源章节与本册目录不一致，保留待核'))
    return units


def main(root):
    db=sqlite3.connect((ROOT/'content.sqlite').resolve().as_uri()+'?mode=ro',uri=True)
    original=sqlite3.connect((root/'catalog.sqlite').resolve().as_uri()+'?immutable=1&mode=ro',uri=True)
    OUT.mkdir(parents=True,exist_ok=True)
    books=[]
    issues=[]
    for bid,subject,g,term in db.execute("SELECT id,subject,grade,term FROM book WHERE grade IN (1,2) AND series='人教版' AND subject IN ('数学','语文') ORDER BY grade,term,subject DESC"):
        code=str(g)+term
        pages=dict(db.execute("SELECT num,text FROM page WHERE book=? AND source!='quarantined'",(bid,)))
        assert 11 not in pages
        entries=chinese(code,pages,issues) if subject=='语文' else math(code,pages,bid,db,issues)
        if len({e['key'] for e in entries})!=len(entries):
            raise ValueError('duplicate lesson ID')
        end={'1上':116,'1下':125,'2上':124,'2下':129}[code] if subject=='语文' else max(pages)+1
        for entry in reversed(entries):
            entry['pages']=[n for n in range(entry['start'],end) if n in pages]
            assert entry['pages'] and entry['pages'][0]==entry['start']
            end=entry['start']
        section=OUT/bid
        section.mkdir(exist_ok=True)
        hashes=dict(original.execute("SELECT pdfPage,hash FROM page_images WHERE bookId=?",(bid,)))
        for p in sorted({n for e in entries for n in e['pages']}):
            image=root/'prepared-pages-v1'/bid/f'{p}.png'
            if hashlib.sha256(image.read_bytes()).hexdigest()!=hashes[p]:
                raise ValueError(image)
            out=section/f'{p}.webp'
            if not out.exists():
                with Image.open(image) as im:
                    im.thumbnail((1440,2000))
                    im.convert('RGB').save(out.with_suffix('.part'),format='WEBP',quality=87,method=2)
                    out.with_suffix('.part').replace(out)
        books.append(dict(id=bid,subject=subject,grade=g,term=term,entries=entries))
        print(code,subject,len(entries),[sum(len(e.get(k,[])) for e in entries) for k in ['recognition','writing','words','topics','practice']],flush=True)
    assert len(books)==8
    assert sum(len(e.get('practice',[])) for b in books for e in b['entries'])==90
    with TemporaryDirectory(dir=OUT) as tmp:
        dest=Path(tmp)
        (dest/'resources.js').write_text('const library = '+json.dumps(books,ensure_ascii=False,indent=1)+';\n')
        with sqlite3.connect(dest/'primary.sqlite') as pack:
            pack.executescript("""
            CREATE TABLE edition(id TEXT PRIMARY KEY,subject TEXT,grade INT,term TEXT,UNIQUE(subject,grade,term));
            CREATE TABLE entry(book TEXT,key TEXT,title TEXT,section TEXT,printed INT,pdf_page INT,status TEXT,body TEXT,PRIMARY KEY(book,key));
            CREATE TABLE lexeme(book TEXT,key TEXT,kind TEXT,word TEXT,PRIMARY KEY(book,key,kind,word));
            CREATE INDEX by_word ON lexeme(book,word);
            CREATE TABLE exercise(book TEXT,key TEXT,sequence INT,stem TEXT,answer TEXT,expression TEXT,method TEXT,PRIMARY KEY(book,key,sequence));
            """)
            for b in books:
                pack.execute('INSERT INTO edition VALUES(?,?,?,?)',(b['id'],b['subject'],b['grade'],b['term']))
                for e in b['entries']:
                    pack.execute('INSERT INTO entry VALUES(?,?,?,?,?,?,?,?)',(b['id'],e['key'],e['title'],e['section'],e['printed'],e['start'],e['status'],json.dumps(e,ensure_ascii=False)))
                    for field in ('recognition','writing','words'):
                        pack.executemany('INSERT INTO lexeme VALUES(?,?,?,?)',[(b['id'],e['key'],field,t) for t in e.get(field,[])])
                    for i,q in enumerate(e.get('practice',[]),1):
                        pack.execute('INSERT INTO exercise VALUES(?,?,?,?,?,?,?)',(b['id'],e['key'],i,q['stem'],q['answer'],q['expression'],q['check']))
        pack.close()
        report=['# 知芽 · 一二年级课次核对','','[打开资源页](index.html)','','原件采用本地共享教材 SHA-256。每册 PDF 第 11 页已隔离。课次来自本册目录，识写词条按原书附录课号抽取，无法确认的字词不作自动听写。数学练习为单元配套自编题，固定答案需家长核对，原题库审核另见[质量清单](../quality.md)。','','| 册次 | 项目 | PDF 页 | 复核原因或匹配数量 |','|---|---|---|---|']
        report.extend('| '+' | '.join(map(str,row))+' |' for row in issues)
        (dest/'audit.md').write_text('\n'.join(report)+'\n')
        (dest/'index.html').write_bytes((TOOLS/'reader.html').read_bytes())
        for f in dest.iterdir():
            f.replace(OUT/f.name)


if __name__=='__main__':
    main(ROOT/'textbook-library')
