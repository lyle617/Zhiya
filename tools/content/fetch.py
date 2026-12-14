"""Fetch locked public content into a private cache. Run from the repository root."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

import os

TOOLS = Path(__file__).resolve().parent
ROOT = Path(os.environ.get('ZHIYA_DATA_DIR') or TOOLS.parents[1]/'data').resolve()
CACHE = ROOT / 'sources'
M0 = ROOT/'m0'
APE = 'Chenny0808/ape210k'
REVISION = '52c52ebb517fdcd3dc69e908cc45f8bb0a121094'
BLOBS = {
    'train': '6713c82ee3b593c92ce9f8420e38911253fdc3ea',
    'valid': '98baa7ba095f0bd0de5c6aa884d2836a1de2ca3a',
    'test': '43a02df470c702b41c1a98b86e78eb9c76258265',
}


def fingerprint(data, digest):
    if len(digest) == 40:
        return hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest()
    return hashlib.sha256(data).hexdigest()


def download(name, repo, ref, file, digest):
    target = CACHE / name
    if target.exists() and fingerprint(target.read_bytes(), digest) == digest:
        return
    raw = f'https://raw.githubusercontent.com/{repo}/{ref}/{file}'
    cdn = f'https://cdn.jsdelivr.net/gh/{repo}@{ref}/{file}'
    urls = [raw, cdn] if name == 'train' else [cdn, raw]
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        output = Path(tmp) / name
        if name == 'train':
            try:
                archive = Path(tmp) / 'source.zip'
                subprocess.run(['curl', '-fsSL', '--max-time', '110', '-o', str(archive),
                                f'https://codeload.github.com/{repo}/zip/{ref}'], check=True)
                with zipfile.ZipFile(archive) as zipped:
                    entry, = [p for p in zipped.namelist() if p.endswith('/'+file)]
                    data = zipped.read(entry)
                if fingerprint(data, digest) == digest:
                    output.write_bytes(data)
                    output.replace(target)
                    print(name, len(data), 'verified archive', flush=True)
                    return
            except (OSError, ValueError, zipfile.BadZipFile, subprocess.SubprocessError):
                print('Archive unavailable', flush=True)
        commands = [['curl', '-fsSL', '--max-time', '240' if name == 'train' else '55',
                     '--speed-limit', '5000', '--speed-time', '18', '-o', str(output), u] for u in urls]
        endpoint = f'git/blobs/{digest}' if len(digest)==40 else f'contents/{file}?ref={ref}'
        commands.append(['gh','api',f'repos/{repo}/{endpoint}',
                         '-H','Accept: application/vnd.github.raw+json'])
        for cmd in commands:
            try:
                if cmd[0] == 'gh':
                    with output.open('wb') as f:
                        subprocess.run(cmd, stdout=f, check=True, timeout=240)
                else:
                    subprocess.run(cmd, check=True)
                data = output.read_bytes()
                if fingerprint(data, digest) != digest:
                    print(name, 'digest mismatch', flush=True)
                    continue
                output.replace(target)
                print(name, len(data), 'verified', flush=True)
                return
            except (OSError, subprocess.SubprocessError) as error:
                print(name, type(error).__name__, flush=True)
    raise RuntimeError(name)


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    sources = {}
    for key, record in json.loads((TOOLS/'source-results.json').read_text()).items():
        url = record['url']
        if 'cdn.jsdelivr.net/gh/' in url:
            repo, tail = url.split('/gh/')[1].split('@')
            ref, file = tail.split('/',1)
        else:
            owner, project, ref, file = url.split('githubusercontent.com/')[1].split('/',3)
            repo = owner+'/'+project
        sources[key] = repo, ref, file, record['sha256']
    for split, digest in BLOBS.items():
        sources[split] = APE, REVISION, f'data/{split}.ape.json', digest
    for code, digest in {
        '1a':'62e9fe6623a654267c4dabc6c1a88893b6775e42',
        '1b':'8ff0b2a42edc9b4b63fea1dc821599ee2514b2f9',
        '2b':'958da6a6fefea267e50aab912fa9df2a2eda686a',
    }.items():
        repo, ref, _, _ = sources['chinese']
        sources['zh'+code] = repo, ref, f'json_reviewed/zh-lang-grade{code}-textbook-struct.json', digest
    missing = []
    for name in sys.argv[1:] or ['topics','questions','math23','chinese','english','poems','cmath','zh1a','zh1b','zh2b','valid','test','train']:
        try:
            download(name, *sources[name])
        except RuntimeError:
            missing.append(name)
    if missing:
        sys.exit('Missing: ' + ', '.join(missing))


if __name__ == '__main__':
    main()
