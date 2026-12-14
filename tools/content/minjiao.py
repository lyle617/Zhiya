"""Download pinned Fujian English books, verify original chunks, and assemble PDFs."""
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote
import hashlib
import pymupdf
from fetch import CACHE, M0, fingerprint

REV = 'e2b3f62213c77bb8c33c5be355f97625ea1b8b61'
REPO = 'TapXWorld/ChinaTextbook'
DIRECTORY = '小学/英语/闽教版'


def acquire(item, directory):
    target = directory / item['sha']
    if target.exists() and fingerprint(target.read_bytes(),item['sha'])==item['sha']:
        return target
    url=f"https://raw.githubusercontent.com/{REPO}/{REV}/"+quote(item['path'])
    partial = target.with_suffix('.part')
    for _ in range(2):
        result = subprocess.run(['curl','-fsSL','--connect-timeout','8','--max-time','55',
                                 '--continue-at','-','--output',str(partial),url])
        if not result.returncode and fingerprint(partial.read_bytes(),item['sha'])==item['sha']:
            partial.replace(target)
            return target
        if not partial.exists() or not partial.stat().st_size:
            break
    return None


def main():
    directory=CACHE/'minjiao'
    directory.mkdir(parents=True,exist_ok=True)
    index=directory/'index.json'
    if not index.exists():
        rows=json.loads(subprocess.check_output(['gh','api',f'repos/{REPO}/contents/{quote(DIRECTORY)}?ref={REV}']))
        if len(rows)!=22:
            raise ValueError('Unexpected source tree')
        index.write_text(json.dumps([{k:r[k] for k in ('path','sha','size')} for r in rows],ensure_ascii=False,indent=2))
    rows=json.loads(index.read_text())
    manifests=[]
    for grade in range(3,7):
        for term in '上下':
            suffix='一二三四五六'[grade-1]+'年级'+term+'册.pdf'
            parts=sorted((r for r in rows if suffix in r['path']),key=lambda r:r['path'])
            if not parts:
                raise ValueError(suffix)
            name='min-'+str(grade)+('a' if term=='上' else 'b')
            destination=M0/'materials'/(name+'.pdf')
            record={'grade':grade,'term':term,'edition':'闽教版','subject':'英语','parts':len(parts),'file':destination.name}
            manifests.append(record)
            if not sys.argv[1:] or name in sys.argv[1:]:
                chunks=[]
                for item in parts:
                    source=acquire(item,directory)
                    if not source:
                        break
                    chunks.append(source)
                if len(chunks)==len(parts):
                    data=b''.join(c.read_bytes() for c in chunks)
                    with pymupdf.open(stream=data,filetype='pdf') as book:
                        if not book.page_count or book.needs_pass:
                            raise ValueError(name)
                        book[-1].get_pixmap(matrix=pymupdf.Matrix(.15,.15))
                        book[0].get_pixmap(matrix=pymupdf.Matrix(.5,.5)).save(str(destination.with_suffix('.jpg')))
                    tmp=destination.with_suffix('.tmp')
                    tmp.write_bytes(data)
                    tmp.replace(destination)
            if destination.exists():
                with pymupdf.open(destination) as doc:
                    record.update(pageCount=doc.page_count,bookId=hashlib.sha256(destination.read_bytes()).hexdigest(),
                                  cover='materials/'+destination.with_suffix('.jpg').name)
            print(name,record.get('pageCount','pending'),flush=True)
    manifest=M0/'minjiao.json'
    manifest.with_suffix('.tmp').write_text(json.dumps(manifests,ensure_ascii=False,indent=2))
    manifest.with_suffix('.tmp').replace(manifest)


if __name__=='__main__':
    main()
