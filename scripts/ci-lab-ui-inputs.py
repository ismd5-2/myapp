#!/usr/bin/env python3
"""Verified offline browser inputs. No host package installation or browser execution."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import zipfile

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
MAX_ARCHIVE=512*1024**2

def check(ok,code):
    if not ok:
        raise ValueError(code)

def digest(p,limit):
    check(p.is_file() and not p.is_symlink() and p.stat().st_nlink==1
          and 0<p.stat().st_size<=limit,"ldr_ui_input_invalid")
    with p.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()

def rows(manifest):
    check(isinstance(manifest,dict) and manifest.get("schema")==1 and manifest.get("repositoryId")==REPO
          and isinstance(manifest.get("browserVersion"),str)
          and re.fullmatch(r"\d+\.\d+\.\d+\.\d+",manifest["browserVersion"])
          and re.fullmatch(r"[a-f0-9]{64}",manifest.get("browserSha256",""))
          and isinstance(manifest.get("packages"),list) and 0<len(manifest["packages"])<=150,"ldr_ui_lock_invalid")
    seen=set()
    files=set()
    total=0
    for p in manifest["packages"]:
        check(isinstance(p,dict) and set(p)=={"file","package","version","arch","sha256","bytes"}
              and isinstance(p["file"],str) and re.fullmatch(r"[A-Za-z0-9_+.~%:-]+\.deb",p["file"])
              and isinstance(p["package"],str) and re.fullmatch(r"[a-z0-9][a-z0-9+.-]+",p["package"])
              and isinstance(p["version"],str) and re.fullmatch(r"[A-Za-z0-9.+:~_-]+",p["version"])
              and p["arch"] in ("amd64","all") and isinstance(p["sha256"],str)
              and re.fullmatch(r"[a-f0-9]{64}",p["sha256"])
              and type(p["bytes"]) is int and 0<p["bytes"]<=MAX_ARCHIVE
              and p["package"] not in seen and p["file"] not in files,"ldr_ui_package_invalid")
        seen.add(p["package"]);files.add(p["file"]);total+=p["bytes"]
    check(total<=1024**3,"ldr_ui_package_budget")
    return manifest["packages"]

def validate_bundle(root,manifest):
    root=Path(root)
    package_rows=rows(manifest)
    debs=root/"debs"
    check(debs.is_dir() and not debs.is_symlink()
          and {p.name for p in debs.iterdir()}=={p["file"] for p in package_rows},"ldr_ui_package_set_mismatch")
    check(digest(root/"chrome.zip",MAX_ARCHIVE)==manifest["browserSha256"],"ldr_ui_browser_digest")
    for row in package_rows:
        p=debs/row["file"]
        check(digest(p,MAX_ARCHIVE)==row["sha256"] and p.stat().st_size==row["bytes"],"ldr_ui_package_digest")
        for field,key in (("Package","package"),("Version","version"),("Architecture","arch")):
            actual=subprocess.check_output(["dpkg-deb","-f",str(p),field],text=True,timeout=15).strip()
            check(actual==row[key],"ldr_ui_package_metadata")
    return {"status":"verified-browser-inputs-only","packages":len(package_rows),"readinessAuthorized":False}

def extract_browser(archive,target,expected):
    check(digest(archive,MAX_ARCHIVE)==expected,"ldr_ui_browser_digest")
    target=Path(target)
    check(target.is_dir() and not target.is_symlink() and not any(target.iterdir()),"ldr_ui_target_not_empty")
    with zipfile.ZipFile(archive) as z:
        entries=z.infolist()
        check(0<len(entries)<=10000 and sum(x.file_size for x in entries)<=1024**3,"ldr_ui_zip_limit")
        seen=set()
        for x in entries:
            p=PurePosixPath(x.filename)
            mode=x.external_attr>>16
            check(p.parts and p.parts[0]=="chrome-headless-shell-linux64" and not p.is_absolute()
                  and ".." not in p.parts and "\\" not in x.filename and len(x.filename)<=512
                  and all(ord(c)>=32 for c in x.filename)
                  and str(p) not in seen and not x.flag_bits&1
                  and stat.S_IFMT(mode) in (0,stat.S_IFDIR,stat.S_IFREG),"ldr_ui_zip_path")
            seen.add(str(p))
        for x in entries:
            p=target/PurePosixPath(x.filename)
            if x.is_dir():
                p.mkdir(mode=0o700,parents=True,exist_ok=True)
            else:
                p.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
                with z.open(x) as inp,p.open("xb") as out:
                    shutil.copyfileobj(inp,out,1024*1024)
                p.chmod(0o700 if (x.external_attr>>16)&0o111 else 0o600)
    binary=target/"chrome-headless-shell-linux64/chrome-headless-shell"
    check(binary.is_file() and os.access(binary,os.X_OK),"ldr_ui_browser_missing")
    return binary

def main():
    os.umask(0o077)
    p=argparse.ArgumentParser()
    p.add_argument("command",choices=["verify","extract"])
    p.add_argument("--bundle",required=True)
    p.add_argument("--manifest",required=True)
    p.add_argument("--target")
    a=p.parse_args()
    try:
        manifest=json.loads(Path(a.manifest).read_text())
        if a.command=="verify":
            print(json.dumps(validate_bundle(a.bundle,manifest)))
        else:
            rows(manifest)
            check(a.target and os.geteuid()!=0,"ldr_ui_nonroot_required")
            extract_browser(Path(a.bundle)/"chrome.zip",a.target,manifest["browserSha256"])
            print(json.dumps({"status":"browser-extracted","readinessAuthorized":False}))
        return 0
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError,zipfile.BadZipFile):
        print(json.dumps({"status":"blocked","code":"ldr_ui_inputs_failed","readinessAuthorized":False}))
        return 2
if __name__=="__main__": raise SystemExit(main())
