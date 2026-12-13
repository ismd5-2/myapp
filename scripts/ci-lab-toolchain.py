#!/usr/bin/env python3
"""Materialize pinned Linux x64 CI tool archives in a private, versioned prefix.

No apt install, service changes, runner registration, network or binary execution.
Use an operator-controlled directory and an independently reviewed dependency lock.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import shutil
import stat
import tarfile
import tempfile
import unittest

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
FILES = {"runner": "runner.tar.gz", "node": "node.tar.xz", "gh": "gh.tar.gz"}
HOSTS = {"runner": "https://github.com/actions/runner/releases/download/",
         "node": "https://nodejs.org/dist/", "gh": "https://github.com/cli/cli/releases/download/"}
LIMIT = 2 * 1024**3
MAX_MEMBERS = 40000

def require(ok, code):
    if not ok:
        raise ValueError(code)

def private_dir(path):
    p = Path(path).absolute()
    s = p.lstat()
    require(p.resolve() == p and stat.S_ISDIR(s.st_mode) and s.st_uid == os.geteuid()
            and not s.st_mode & 0o077, "ldr_private_directory_required")
    return p

def hash_file(p):
    h = hashlib.sha256()
    fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        s = os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_size <= LIMIT, "ldr_artifact_invalid")
        for b in iter(lambda: f.read(1024*1024), b""):
            h.update(b)
        e = os.fstat(f.fileno())
        require((e.st_size,e.st_mtime_ns)==(s.st_size,s.st_mtime_ns),"ldr_artifact_changed")
    return h.hexdigest()

def lock_rows(lock, expected):
    require(isinstance(lock,dict) and lock.get("schema")==1 and lock.get("repositoryId")==REPO
            and isinstance(expected,str) and re.fullmatch(r"[a-f0-9]{40}",expected)
            and lock.get("sourceSha")==expected and isinstance(lock.get("inputs"),list)
            and len(lock["inputs"])<=32,"ldr_lock_invalid")
    rows = {}
    for row in lock["inputs"]:
        require(isinstance(row,dict) and isinstance(row.get("id"),str),"ldr_lock_invalid")
        name=row["id"]
        require(name not in rows,"ldr_duplicate_input")
        rows[name]=row
    result=[]
    for name in FILES:
        row=rows.get(name,{})
        version=row.get("version")
        digest=row.get("sha256")
        require(isinstance(version,str) and re.fullmatch(r"\d+\.\d+\.\d+",version)
                and isinstance(digest,str) and re.fullmatch(r"[a-f0-9]{64}",digest),"ldr_pin_missing")
        expected_url = {
            "runner": HOSTS["runner"]+f"v{version}/actions-runner-linux-x64-{version}.tar.gz",
            "node": HOSTS["node"]+f"v{version}/node-v{version}-linux-x64.tar.xz",
            "gh": HOSTS["gh"]+f"v{version}/gh_{version}_linux_amd64.tar.gz"}[name]
        require(row.get("source")==expected_url,"ldr_pin_origin_invalid")
        result.append({"id":name,"version":version,"sha256":digest,"source":expected_url})
    return result

def clean_name(name):
    require(isinstance(name,str) and len(name)<=512 and "\x00" not in name and "\\" not in name
            and not name.startswith("/"),"ldr_tar_path_invalid")
    p=PurePosixPath(name)
    require(".." not in p.parts and all(ord(c)>=32 for c in name),"ldr_tar_path_invalid")
    return p.as_posix()

def extract(archive, target):
    """Extract only approved regular files, directories and internal file symlinks.
    Links are created last, after every regular file, and never used as parents.
    """
    with tarfile.open(archive,"r:*") as tar:
        entries={}
        total=0
        for member in tar:
            name=clean_name(member.name)
            if name==".":
                require(member.isdir(),"ldr_tar_root_invalid")
                continue
            require(len(entries)<MAX_MEMBERS and name not in entries,"ldr_tar_duplicate_or_limit")
            require(member.isdir() or member.isreg() or member.issym(),"ldr_tar_type_invalid")
            require(not member.sparse and 0<=member.size<=LIMIT,"ldr_tar_size_invalid")
            total+=member.size
            require(total<=LIMIT,"ldr_tar_limit")
            entries[name]=member
        for name,m in entries.items():
            for parent in PurePosixPath(name).parents:
                p=str(parent)
                require(p not in entries or entries[p].isdir(),"ldr_tar_parent_invalid")
            if m.issym():
                link=m.linkname
                require(link and not link.startswith("/") and "\\" not in link and
                        len(link)<=512 and all(ord(c)>=32 for c in link),"ldr_tar_link_invalid")
                dest=posixpath.normpath(posixpath.join(posixpath.dirname(name),link))
                require(dest in entries and entries[dest].isreg(),"ldr_tar_link_invalid")
        require(shutil.disk_usage(target).free>=total+64*1024**2,"ldr_disk_capacity")
        for name,m in entries.items():
            p=target/name
            if m.isdir():
                p.mkdir(mode=0o700,parents=True,exist_ok=True)
            elif m.isreg():
                p.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
                with tar.extractfile(m) as src, p.open("xb") as out:
                    shutil.copyfileobj(src,out,1024*1024)
                require(p.stat().st_size==m.size,"ldr_tar_size_invalid")
                p.chmod(0o700 if m.mode & 0o111 else 0o600)
        for name,m in entries.items():
            if m.issym():
                p=target/name
                p.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
                p.symlink_to(m.linkname)

def tree_manifest(root):
    result={}
    for base,dirs,files in os.walk(root,followlinks=False):
        for name in sorted(dirs+files):
            p=Path(base)/name
            rel=p.relative_to(root).as_posix()
            if rel=="receipt.json":
                continue
            require(len(result)<MAX_MEMBERS*3,"ldr_tree_limit")
            s=p.lstat()
            require(s.st_uid==os.geteuid(),"ldr_tree_owner")
            if stat.S_ISLNK(s.st_mode):
                result[rel]={"type":"link","target":os.readlink(p)}
            elif stat.S_ISDIR(s.st_mode):
                require(not s.st_mode&0o077,"ldr_tree_mode")
                result[rel]={"type":"dir","mode":stat.S_IMODE(s.st_mode)}
            else:
                require(stat.S_ISREG(s.st_mode) and not s.st_mode&0o077,"ldr_tree_type")
                result[rel]={"type":"file","mode":stat.S_IMODE(s.st_mode),"sha256":hash_file(p)}
    return result

def materialize(lock, expected, source, prefix, apply=False):
    rows=lock_rows(lock,expected)
    prefix=private_dir(prefix)
    source=private_dir(source)
    require(prefix!=source and prefix not in source.parents and source not in prefix.parents,"ldr_workspace_overlap")
    identity={"schema":1,"repositoryId":REPO,"sourceSha":expected,"inputs":rows}
    tag=hashlib.sha256(json.dumps(identity,sort_keys=True).encode()).hexdigest()
    dest=prefix/("toolchain-"+tag)
    if not apply:
        return {"status":"plan-only","destination":dest.name,"inputs":[x["id"] for x in rows],"readinessAuthorized":False}
    lockpath=prefix/".materialize-lock"
    fd=os.open(lockpath,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    try:
        if dest.exists() or dest.is_symlink():
            private_dir(dest)
            receipt=dest/"receipt.json"
            require(not receipt.is_symlink() and receipt.stat().st_size<=32*1024**2,"ldr_receipt_invalid")
            value=json.loads(receipt.read_text())
            require(value=={"identity":identity,"tree":tree_manifest(dest)},"ldr_existing_tree_mismatch")
            return {"status":"already-verified","destination":dest.name,"readinessAuthorized":False}
        require(shutil.disk_usage(prefix).free>=4*1024**3,"ldr_disk_capacity")
        # Private temp directory under the same filesystem; no existing directory is modified.
        with tempfile.TemporaryDirectory(prefix=".stage-",dir=prefix) as tmp:
            stage=Path(tmp)/"tree"
            stage.mkdir(mode=0o700)
            for row in rows:
                name=row["id"]
                src=source/FILES[name]
                require(src.resolve()==src and hash_file(src)==row["sha256"],"ldr_artifact_digest_mismatch")
                snap=Path(tmp)/FILES[name]
                with src.open("rb") as inp,snap.open("xb") as out:
                    shutil.copyfileobj(inp,out,1024*1024)
                require(hash_file(snap)==row["sha256"],"ldr_artifact_digest_mismatch")
                target=stage/name
                target.mkdir(mode=0o700)
                extract(snap,target)
                snap.unlink()
            value={"identity":identity,"tree":tree_manifest(stage)}
            with (stage/"receipt.json").open("x") as f:
                json.dump(value,f,sort_keys=True)
                f.flush()
                os.fsync(f.fileno())
            # Cooperative exclusive lock in owner-only prefix; never replace existing data.
            require(not dest.exists() and not dest.is_symlink(),"ldr_destination_exists")
            os.rename(stage,dest)
        return {"status":"materialized-unregistered","destination":dest.name,"files":len(value["tree"]),"readinessAuthorized":False}
    finally:
        os.close(fd)
        lockpath.unlink()

def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--lock",required=True)
    p.add_argument("--source-sha",required=True)
    p.add_argument("--archives",required=True)
    p.add_argument("--prefix",required=True)
    p.add_argument("--apply",action="store_true")
    a=p.parse_args()
    try:
        path=Path(a.lock)
        require(path.is_file() and not path.is_symlink() and path.stat().st_size<=1024*1024,"ldr_lock_invalid")
        print(json.dumps(materialize(json.loads(path.read_text()),a.source_sha,a.archives,a.prefix,a.apply)))
        return 0
    except (ValueError,OSError,tarfile.TarError,TypeError,KeyError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_materialization_failed"}))
        return 2

if __name__=="__main__":
    raise SystemExit(main())
