"""Check the derived pack, including cross-edition and holdout invariants."""
import sqlite3
import json
from fractions import Fraction
from pathlib import Path

from fetch import ROOT as root
db=sqlite3.connect((root/'content.sqlite').resolve().as_uri()+'?mode=ro',uri=True)


def count(sql):
    return db.execute(sql).fetchone()[0]


assert count('PRAGMA integrity_check')=='ok'
assert not db.execute('PRAGMA foreign_key_check').fetchall()
assert count('SELECT count(*) FROM book')>=56
assert count('SELECT count(*) FROM page')==count('SELECT sum(pages) FROM book')
assert not count('SELECT count(*) FROM book WHERE id NOT IN (SELECT book FROM lesson)')
assert not count("SELECT count(*) FROM alignment WHERE src='PEP' AND book IS NOT NULL")
assert not count("SELECT count(*) FROM page p JOIN search s ON s.book=p.book AND s.num=p.num WHERE p.source='quarantined'")
assert not count("SELECT count(*) FROM lesson l JOIN page p ON p.book=l.book AND p.num=l.pdf_page WHERE p.source='quarantined'")
assert count("SELECT count(*) FROM word_index WHERE word='妈妈'")>0
assert count('SELECT count(*) FROM holdout')==600
assert count("SELECT count(*) FROM question WHERE src IN ('valid','test') AND disposition!='评测保留'")==0
assert not count("""SELECT count(*) FROM question WHERE src NOT IN ('valid','test')
 AND disposition!='隔离' AND fingerprint IN (
 SELECT fingerprint FROM holdout UNION SELECT fingerprint FROM question WHERE src IN ('valid','test'))""")
assert count("SELECT count(*) FROM topic_coverage")==297
assert count("SELECT count(*) FROM question WHERE topic='cnm_p039'")==4
assert count("SELECT count(*) FROM question WHERE src='taxonomy' AND flags LIKE '%有历史排除记录%' AND disposition!='隔离'")==0
answers={}
if (root/'session-eval.json').exists():
    answers=json.loads((root/'session-eval.json').read_text())['predictions']
    assert len(answers)==30
disputes=[]
for key,response in answers.items():
    gold=db.execute('SELECT gold FROM holdout WHERE id=?',(int(key),)).fetchone()[0]
    if Fraction(gold)!=Fraction(response):
        disputes.append((key,response,gold))
print('Session sample differences',disputes)
for name,sql in {
    'books':"SELECT subject,series,count(*) FROM book GROUP BY 1,2",
    'lesson checks':"SELECT basis,status,count(*) FROM lesson GROUP BY 1,2",
    'material matches':"SELECT src,status,count(*) FROM alignment GROUP BY 1,2",
    'questions':"SELECT src,disposition,count(*) FROM question GROUP BY 1,2",
    'excluded pages':"SELECT count(*) FROM page WHERE source='quarantined'",
    'repeats':"SELECT count(*),sum(variants>1) FROM repeats",
    'leakage prevented':"SELECT count(*) FROM question WHERE flags LIKE '%评测重叠%'",
}.items():
    print(name, db.execute(sql).fetchall())
