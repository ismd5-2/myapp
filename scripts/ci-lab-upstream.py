#!/usr/bin/env python3
"""Fetch explicitly pinned public APT packages through signed repository metadata.
No host APT update, install, execution, credentials or readiness authorization.
Caller reviews key fingerprint and exact package versions before applying.
"""
import argparse
import datetime
import email.utils
import gzip
import lzma
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
REPOS={
 "mongo":("https://repo.mongodb.org/apt/ubuntu/","dists/noble/mongodb-org/8.0/","multiverse/binary-amd64/Packages.gz","detached"),
 "redis":("https://packages.redis.io/deb/","dists/noble/","main/binary-amd64/Packages.gz","inline"),
 "docker":("https://download.docker.com/linux/ubuntu/","dists/noble/","stable/binary-amd64/Packages.gz","inline"),
 **{f"ubuntu-{pocket}-{component}":("https://security.ubuntu.com/ubuntu/" if pocket=="security" else "https://archive.ubuntu.com/ubuntu/",f"dists/noble-{pocket}/",f"{component}/binary-amd64/Packages.gz","inline") for pocket in ("updates","security") for component in ("main","universe")},
 **{f"ubuntu-base-{component}":("https://archive.ubuntu.com/ubuntu/","dists/noble/",f"{component}/binary-amd64/Packages.xz","inline") for component in ("main","universe")},
}
def check(ok,code):
    if not ok:raise ValueError(code)
def private(p):
    p=Path(p).absolute();s=p.lstat()
    check(p.resolve()==p and p.is_dir() and s.st_uid==os.geteuid() and not s.st_mode&0o077,"ldr_upstream_private_dir")
    return p
def digest(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def command(args,timeout=60):
    return subprocess.check_output(args,stderr=subprocess.PIPE,timeout=timeout,text=True)
def download(url,p,limit):
    check(re.fullmatch(r"https://[A-Za-z0-9.-]+/[A-Za-z0-9._/+~%:-]+",url) and not any(x in (".","..") for x in url.split("/")),"ldr_upstream_url")
    subprocess.run(["curl","--disable","--proto","=https","--fail","--silent","--show-error","--max-time","180","--max-filesize",str(limit),"--output",str(p),url],check=True,timeout=190)
    check(p.is_file() and 0<p.stat().st_size<=limit,"ldr_upstream_size")
def release_rows(text,index,now,immutable_base=False):
    date=re.findall(r"^Date: (.+)$",text,re.M)
    check(len(date)==1,"ldr_upstream_release_date")
    dt=email.utils.parsedate_to_datetime(date[0])
    check(dt.tzinfo is not None,"ldr_upstream_release_date")
    # Noble release pocket is immutable historical metadata, not an update feed.
    age=(now-dt).total_seconds()
    check(0<=age and (immutable_base or age<=14*86400),"ldr_upstream_release_stale")
    if immutable_base:
        check(re.findall(r"^Suite: (.+)$",text,re.M)==["noble"] and re.findall(r"^Codename: (.+)$",text,re.M)==["noble"],"ldr_upstream_base_identity")
    valid=re.findall(r"^Valid-Until: (.+)$",text,re.M)
    check(len(valid)<=1,"ldr_upstream_release_expired")
    if valid:
        expires=email.utils.parsedate_to_datetime(valid[0])
        check(expires.tzinfo is not None and expires>=now,"ldr_upstream_release_expired")
    sections=re.findall(r"^SHA256:\n((?: [^\n]+\n)+)",text,re.M)
    check(len(sections)==1,"ldr_upstream_index_hash")
    found=[x.split() for x in sections[0].splitlines() if x.split()[-1]==index]
    check(len(found)==1 and len(found[0])==3 and re.fullmatch(r"[a-f0-9]{64}",found[0][0]) and found[0][1].isdigit(),"ldr_upstream_index_hash")
    return found[0][0],int(found[0][1])
def parse_index(raw):
    result=[]
    for paragraph in raw.split("\n\n"):
        row={}
        for line in paragraph.splitlines():
            if ": " in line and not line.startswith((" ","\t")):
                k,v=line.split(": ",1)
                check(k not in row,"ldr_upstream_duplicate_field")
                row[k]=v
        if row:result.append(row)
    return result
def select(rows,pins,base):
    result=[]
    for pin in pins:
        check(isinstance(pin,dict) and set(pin)=={"package","version","sha256"} and re.fullmatch(r"[a-z0-9][a-z0-9+.-]+",pin["package"]) and re.fullmatch(r"[A-Za-z0-9.+:~_-]+",pin["version"]) and re.fullmatch(r"[a-f0-9]{64}",pin["sha256"]),"ldr_upstream_pin_invalid")
        matches=[r for r in rows if r.get("Package")==pin["package"] and r.get("Version")==pin["version"] and r.get("Architecture") in ("amd64","all")]
        check(len(matches)==1,"ldr_upstream_pin_missing")
        r=matches[0];file=r["Filename"]
        check(r["SHA256"]==pin["sha256"] and re.fullmatch(r"(?:dists/noble/|pool/)[A-Za-z0-9._/+~%-]+\.deb",file) and not any(x in (".","..") for x in file.split("/")) and r["Size"].isdigit() and 0<int(r["Size"])<=512*1024**2,"ldr_upstream_pin_mismatch")
        result.append({"file":Path(file).name,"package":r["Package"],"version":r["Version"],"arch":r["Architecture"],"sha256":r["SHA256"],"bytes":int(r["Size"]),"source":base+file,"depends":r.get("Depends","")})
    check(len({r["file"] for r in result})==len(result) and sum(r["bytes"] for r in result)<=2*1024**3,"ldr_upstream_budget")
    return result
def require_signer(status,fingerprint):
    records=[x.split() for x in status.splitlines() if x.startswith("[GNUPG:] ")]
    valid=[x for x in records if len(x)>2 and x[1]=="VALIDSIG"]
    rejected={"BADSIG","ERRSIG","EXPSIG","EXPKEYSIG","REVKEYSIG","KEYEXPIRED","SIGEXPIRED","KEYREVOKED"}
    check(len(valid)==1 and fingerprint in (valid[0][2],valid[0][-1])
          and not any(len(x)>1 and x[1] in rejected for x in records),"ldr_upstream_signer")

def verify_release(stage,kind,keyring,fingerprint,now):
    base,prefix,index,mode=REPOS[kind]
    check(re.fullmatch(r"[A-F0-9]{40}",fingerprint),"ldr_upstream_fingerprint")
    if mode=="detached":
        download(base+prefix+"Release",stage/"release",1024**2)
        download(base+prefix+"Release.gpg",stage/"signature",64*1024)
        args=["gpgv","--status-fd","1","--keyring",str(keyring),str(stage/"signature"),str(stage/"release")]
    else:
        download(base+prefix+"InRelease",stage/"release",1024**2)
        args=["gpgv","--status-fd","1","--keyring",str(keyring),"--output",str(stage/"verified-release"),str(stage/"release")]
    status=command(args)
    require_signer(status,fingerprint)
    h,n=release_rows((stage/("release" if mode=="detached" else "verified-release")).read_text(),index,now,kind.startswith("ubuntu-base-"))
    check(0<n<=32*1024**2,"ldr_upstream_index_size")
    download(base+prefix+index,stage/"index.gz",32*1024**2)
    check((stage/"index.gz").stat().st_size==n and digest(stage/"index.gz")==h,"ldr_upstream_index_digest")
    opener=lzma.open if index.endswith(".xz") else gzip.open
    with opener(stage/"index.gz","rb") as f:raw=f.read(192*1024**2+1)
    check(len(raw)<=192*1024**2,"ldr_upstream_index_size")
    return parse_index(raw.decode())
def run(lock,expected,keys,out,apply=False):
    out=private(out);keys=private(keys)
    check(not any(out.iterdir()) and out!=keys and out not in keys.parents and keys not in out.parents,"ldr_upstream_workspace")
    check(isinstance(lock,dict) and set(lock)=={"schema","repositoryId","sourceSha","repositories"} and lock["schema"]==1 and lock["repositoryId"]==REPO and re.fullmatch(r"[a-f0-9]{40}",expected) and lock["sourceSha"]==expected and isinstance(lock["repositories"],list) and 0<len(lock["repositories"])<=len(REPOS),"ldr_upstream_lock")
    seen=set()
    for r in lock["repositories"]:
        check(isinstance(r,dict) and set(r)=={"id","fingerprint","pins"} and r["id"] in REPOS and r["id"] not in seen and re.fullmatch(r"[A-F0-9]{40}",r["fingerprint"]) and isinstance(r["pins"],list) and 0<len(r["pins"])<=30,"ldr_upstream_repository")
        seen.add(r["id"])
        check(len({p["package"] for p in r["pins"]})==len(r["pins"]),"ldr_upstream_duplicate_pin")
        for p in r["pins"]:check(set(p)=={"package","version","sha256"} and re.fullmatch(r"[a-f0-9]{64}",p["sha256"]),"ldr_upstream_pin_invalid")
    if not apply:return {"status":"upstream-plan-only","repositories":len(seen),"readinessAuthorized":False}
    check(shutil.disk_usage(out).free>=5*1024**3,"ldr_upstream_capacity")
    aggregate=0
    with tempfile.TemporaryDirectory(prefix=".fetch-",dir=out) as tmp:
        stage=Path(tmp);results={}
        for r in lock["repositories"]:
            kind=r["id"];root=stage/kind;root.mkdir(mode=0o700)
            key=keys/(kind+".gpg")
            check(key.is_file() and not key.is_symlink() and key.stat().st_size<=1024**2,"ldr_upstream_key")
            rows=verify_release(root,kind,key,r["fingerprint"],datetime.datetime.now(datetime.timezone.utc))
            selected=select(rows,r["pins"],REPOS[kind][0]);debs=root/"debs";debs.mkdir(mode=0o700)
            aggregate+=sum(x["bytes"] for x in selected)
            check(aggregate<=3*1024**3,"ldr_upstream_budget")
            for row in selected:
                p=debs/row["file"];download(row["source"],p,row["bytes"])
                check(p.stat().st_size==row["bytes"] and digest(p)==row["sha256"],"ldr_upstream_package_digest")
                for field,k in (("Package","package"),("Version","version"),("Architecture","arch")):
                    check(command(["dpkg-deb","-f",str(p),field]).strip()==row[k],"ldr_upstream_package_metadata")
            results[kind]=selected
        receipt={"schema":1,"repositoryId":REPO,"sourceSha":expected,"status":"upstream-pins-verified-not-closure","repositories":results,"readinessAuthorized":False}
        (stage/"receipt.json").write_text(json.dumps(receipt,indent=2)+"\n")
        # Publish one directory only after every package verifies.
        os.rename(stage,out/"verified")
    return {"status":"upstream-pins-verified-not-closure","packages":sum(map(len,results.values())),"readinessAuthorized":False}
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("lock","source-sha","keys","out"):p.add_argument("--"+k,required=True)
    p.add_argument("--apply",action="store_true");a=p.parse_args()
    try:
        file=Path(a.lock);check(file.is_file() and not file.is_symlink() and file.stat().st_size<=1024**2,"ldr_upstream_lock")
        print(json.dumps(run(json.loads(file.read_text()),a.source_sha,a.keys,a.out,a.apply)))
        return 0
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_upstream_failed","readinessAuthorized":False}))
        return 2
if __name__=="__main__":raise SystemExit(main())
