"""Create a review workbook in Markdown, keeping only derived data in the report."""
import sqlite3
from pathlib import Path
import json

from fetch import ROOT as root
db=sqlite3.connect((root/'content.sqlite').resolve().as_uri()+'?mode=ro',uri=True)
db.row_factory=sqlite3.Row
books=list(db.execute("SELECT * FROM book ORDER BY subject,series,grade,term"))
lines=['# 知芽 · 逐册逐课机器审核','',
       '按原件哈希独立定位。正文候选表示标题或目标名称命中，须结合原页确认。页码为 PDF 顺序。数学使用课程目标，语文使用目录条目，英语使用单元。待核页与多义匹配禁止自动发布。','',
       '| 教材 | 记录数 | 有候选页 | 无定位 | 隔离页 |','|---|---:|---:|---:|---:|']
details=[]
for b in books:
    name=f"{b['series']} {b['subject']} {b['grade']}{b['term']}"
    lessons=list(db.execute("SELECT * FROM lesson WHERE book=? ORDER BY coalesce(pdf_page,9999),key",(b['id'],)))
    missing=sum(l['pdf_page'] is None for l in lessons)
    blocked=[str(r[0]) for r in db.execute("SELECT num FROM page WHERE book=? AND source='quarantined'",(b['id'],))]
    lines.append(f"|[{name}](#b{b['id'][:10]})|{len(lessons)}|{len(lessons)-missing}|{missing}|{len(blocked)}|")
    details.extend(['',f'<a id="b{b["id"][:10]}"></a>',f'## {name}','',
        f"原件 {b['id']} · {b['pages']} 页 · {b['publisher_evidence'] or '出版方待核'} · {b['edition_evidence'] or '印次待核'}",
        '', '隔离页 '+('、'.join(blocked) or '无命中'), '',
        '| 目录编号或目标 | 课题 | 页 | 依据 | 目标 | 核对标准 |','|---|---|---|---|---|---|'])
    for l in lessons:
        details.append('| '+' | '.join(str(x).replace('|','／').replace('\n',' ') for x in
             [l['key'] if l['basis']=='objective' else l['section'],l['title'],l['pdf_page'] or '待核',
              l['status'],l['goal'],'；'.join(json.loads(l['criteria']))])+' |')
lines+=['','## 语文二上外部目录对照','','| 单元 | 课题 | 印刷页 | PDF 候选页 | 核对结果 |','|---|---|---|---|---|']
for row in db.execute("SELECT body,page,status FROM material JOIN alignment USING(src,entry) WHERE src='zh2a' ORDER BY material.rowid"):
    chapter=json.loads(row['body'])
    lines.append(f"|{chapter['unit']}|{chapter['name']}|{chapter.get('page','')}|{row['page'] or '待核'}|{row['status']}|")
(root/'lessons.md').write_text('\n'.join(lines+details)+'\n')
lines=['# 知芽 · 题库审核','',
       '算式相符只检验参考表达式与答案的一致性。训练候选、待复核、隔离和保留评测分开统计。所有项目均需确认原题题意、图形和目标适配。','',
       '| 数据 | 状态 | 数量 |','|---|---|---:|']
for row in db.execute('SELECT src,disposition,count(*) FROM question GROUP BY src,disposition'):
    lines.append('| '+' | '.join(map(str,row))+' |')
lines+=['','## 二年级上册 · 2～6 的乘法口诀','',
        '| 编号 | 题干 | 算式 | 参考答案 | 处理 |','|---|---|---|---|---|']
for r in db.execute("SELECT id,stem,expression,answer,coalesce(nullif(flags,''),disposition) FROM question WHERE topic='cnm_p039'"):
    lines.append('| '+' | '.join(map(str,r))+' |')
lines+=['','## 按目标查看','',
        '| 编号 | 目标 | 参考页 | 依据 | 总数 | 仅算式通过 |','|---|---|---|---|---:|---:|']
for r in db.execute('SELECT * FROM topic_coverage ORDER BY key'):
    lines.append('| '+' | '.join(str(v) if v is not None else '待核' for v in r)+' |')
lines+=['','## 逐题结果','',
        '| 编号 | 状态 | 原因或待查项 |','|---|---|---|']
for r in db.execute("SELECT id,disposition,flags FROM question WHERE src='taxonomy' ORDER BY id"):
    lines.append(f"| {r[0]} | {r[1]} | {r[2].replace('|','、').lstrip('、') or '需确认题意'} |")
(root/'quality.md').write_text('\n'.join(lines)+'\n')
print(len(books),'books',db.execute('SELECT count(*) FROM lesson').fetchone()[0],'lesson candidates')
