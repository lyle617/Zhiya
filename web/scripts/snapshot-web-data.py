"""Create a verified, relocatable snapshot of the workbench's persistent data."""
import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

# Explicitly select application state. Local deployment logs can contain old credentials.
FILES = ("accounts.sqlite", "master.key", "practice-item-jobs.sqlite", "answer-review-jobs.sqlite")
DIRECTORIES = ("tenants", "config")


def inventory(root):
    files = {}
    paths = [root / name for name in FILES if (root / name).exists()]
    for db in tuple(paths):
        if db.suffix == ".sqlite":
            paths.extend(sidecar for suffix in ("-wal", "-journal")
                         if (sidecar := db.with_name(db.name + suffix)).exists())
    for name in DIRECTORIES:
        directory = root / name
        if directory.is_symlink():
            raise ValueError("Unexpected symbolic link in data directory")
        paths.extend(sorted(directory.rglob("*")))
        if directory.exists():
            paths.append(directory)
    for file in paths:
        if file.is_symlink():
            raise ValueError("Unexpected symbolic link in application state")
        if file.name.endswith("-shm"):
            continue
        stat = file.stat()
        # SQLite readers can create empty WAL/SHM sidecars. Neither contains a committed write.
        if file.name.endswith("-wal") and not stat.st_size:
            continue
        files[file.relative_to(root)] = ((stat.st_ino,) if file.is_dir()
                                         else (stat.st_ino, stat.st_size, stat.st_mtime_ns))
    return files


def sqlite_copy(source, dest):
    with closing(sqlite3.connect(source.as_uri()+"?mode=ro", uri=True)) as original:
        with closing(sqlite3.connect(dest)) as copy:
            original.backup(copy)
            copy.execute("PRAGMA journal_mode=DELETE")
            if copy.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise ValueError("SQLite integrity check failed for " + dest.name)


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def snapshot(source, target):
    if source == target or source in target.parents or target.exists():
        raise ValueError("Choose a new output directory outside the source")
    if not (source / "accounts.sqlite").is_file() or not (source / "tenants").is_dir():
        raise ValueError("Missing accounts or tenant data")
    temporary = Path(tempfile.mkdtemp(prefix=".sun-snapshot-", dir=target.parent))
    try:
        data = temporary / "data"
        data.mkdir(mode=0o700)
        before = inventory(source)
        manifest = []
        for relative in sorted(before):
            file, dest = source / relative, data / relative
            if file.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
                continue
            if file.name.endswith(("-wal", "-journal")) and file.with_name(file.name.rsplit("-", 1)[0]).suffix == ".sqlite":
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            if file.suffix == ".sqlite":
                sqlite_copy(file, dest)
            else:
                shutil.copyfile(file, dest)
            dest.chmod(0o600)
            manifest.append({"path": relative.as_posix(), "size": dest.stat().st_size, "sha256": checksum(dest)})
        after = inventory(source)
        if after != before:
            changed = [key for key in before.keys() | after.keys() if before.get(key) != after.get(key)]
            raise RuntimeError(f"Source changed during snapshot ({len(changed)} entries, first: {changed[0]}). Retry.")
        (temporary / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        temporary.rename(target)
        print(f"Snapshot verified: {len(manifest)} files, {sum(row['size'] for row in manifest)} bytes.")
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    snapshot(args.data_dir.resolve(), args.output.resolve())
