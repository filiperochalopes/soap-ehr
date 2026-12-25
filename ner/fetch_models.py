"""Download the pinned model files and check every byte before the image keeps them.

Runs at image build time, never at runtime (the service container has no route to the internet).
A hash mismatch fails the build: a changed upstream file must be reviewed, not absorbed.

    python fetch_models.py --lock models.lock.json --dest /opt/ner
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path


def download(url: str, target: Path) -> str:
    digest = hashlib.sha256()
    request = urllib.request.Request(url, headers={"User-Agent": "soap-ehr-ner-build"})
    with urllib.request.urlopen(request, timeout=300) as response, open(target, "wb") as out:
        for block in iter(lambda: response.read(1 << 20), b""):
            digest.update(block)
            out.write(block)
    return digest.hexdigest()


def safe_member(dest: Path, name: str) -> Path:
    path = (dest / name).resolve()
    if dest.resolve() not in path.parents and path != dest.resolve():
        raise SystemExit(f"archive entry escapes the destination: {name!r}")
    return path


def install(entry: dict, downloaded: Path, dest: Path) -> None:
    kind, target = entry["kind"], dest / entry["dest"]
    if kind == "file":
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(downloaded, target)
    elif kind == "tar.gz":
        target.mkdir(parents=True, exist_ok=True)
        with tarfile.open(downloaded) as tar:
            for member in tar.getmembers():
                safe_member(target, member.name)
            tar.extractall(target, filter="data")
    elif kind == "zip":
        target.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(downloaded) as archive:
            for name in archive.namelist():
                safe_member(target, name)
            archive.extractall(target)
    else:
        raise SystemExit(f"unknown kind {kind!r}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--lock", required=True, type=Path)
    parser.add_argument("--dest", required=True, type=Path)
    args = parser.parse_args()
    lock = json.loads(args.lock.read_text())
    for entry in lock["artifacts"]:
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "download"
            got = download(entry["url"], file)
            if got != entry["sha256"]:
                print(f"FAILED {entry['name']}: sha256 {got[:16]}... differs from the lock {entry['sha256'][:16]}...", file=sys.stderr)
                return 1
            install(entry, file, args.dest)
            print(f"ok {entry['name']} ({entry['license']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
