#!/usr/bin/env python3
"""APT closure rehearsal against an explicit dpkg status snapshot, never host APT state.
Uses only local reviewed .deb files; does not install or download. A solver pass
is conditional on the supplied base snapshot, not proof of guest runtime.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
def check(ok,code):
    if not ok:raise ValueError(code)
def private(p):
    p=Path(p).absolute();s=p.lstat()
    check(p.resolve()==p and re.fullmatch(r"/[A-Za-z0-9_./-]+",str(p)) and p.is_dir() and s.st_uid==os.geteuid() and not s.st_mode&0o077,"ldr_closure_private_dir")
    return p
def regular(p,limit):
    s=p.lstat()
    check(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and 0<s.st_size<=limit,"ldr_closure_file")
    return p
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def metadata(p,field):
    return subprocess.check_output(["dpkg-deb","-f",str(p),field],text=True,timeout=15).strip()
def solver(status,packages,work):
    # New APT configuration with no ambient apt.conf.d, lists, sources, cache,
    # or host dpkg status. Only simulation; no hooks or package scripts.
    for name in ("lists","archives","empty"):
        (work/name).mkdir(mode=0o700)
    config=work/"apt.conf"
    config.write_text("""
Dir::Etc::main "/dev/null";
Dir::Etc::parts "-";
Dir::Etc::sourcelist "/dev/null";
Dir::Etc::sourceparts "-";
Dir::Etc::preferences "/dev/null";
Dir::Etc::preferencesparts "-";
Dir::State::status "STATUS";
Dir::State::lists "LISTS";
Dir::State::extended_states "EXTENDED";
Dir::Cache::archives "ARCHIVES";
Dir::Cache::pkgcache "";
Dir::Cache::srcpkgcache "";
APT::Architecture "amd64";
APT::Architectures { "amd64"; };
APT::Install-Recommends "false";
APT::Install-Suggests "false";
Debug::NoLocking "true";
""".replace("STATUS",str(status)).replace("LISTS",str(work/"lists")).replace("EXTENDED",str(work/"extended")).replace("ARCHIVES",str(work/"archives")))
    return subprocess.run(["apt-get","-s","--no-download","--no-install-recommends","install",*map(str,packages)],
        env={"PATH":"/usr/sbin:/usr/bin:/sbin:/bin","LANG":"C","LC_ALL":"C","APT_CONFIG":str(config),"HOME":"/nonexistent"},
        stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,timeout=90)
def run(lock,expected,bundle,status,workspace,only_new=False):
    bundle=private(bundle);work=private(workspace);status=Path(status).absolute()
    check(not any(work.iterdir()) and bundle!=work and bundle not in work.parents and work not in bundle.parents,"ldr_closure_workspace")
    check(status.resolve()==status and status not in work.parents and work not in status.parents,"ldr_closure_status_path")
    regular(status,32*1024**2)
    check(isinstance(lock,dict) and set(lock)=={"schema","repositoryId","sourceSha","baseImageSha256","statusSha256","packages"}
        and lock["schema"]==1 and lock["repositoryId"]==REPO and re.fullmatch(r"[a-f0-9]{40}",expected) and lock["sourceSha"]==expected
        and re.fullmatch(r"[a-f0-9]{64}",lock["baseImageSha256"]) and re.fullmatch(r"[a-f0-9]{64}",lock["statusSha256"])
        and sha(status)==lock["statusSha256"] and isinstance(lock["packages"],list) and 0<len(lock["packages"])<=200,"ldr_closure_lock")
    names={};files=set();total=0
    for row in lock["packages"]:
        check(isinstance(row,dict) and set(row)=={"file","package","version","arch","sha256","bytes"}
            and re.fullmatch(r"[A-Za-z0-9_+.~%:-]+\.deb",row["file"]) and re.fullmatch(r"[a-z0-9][a-z0-9+.-]+",row["package"])
            and re.fullmatch(r"[A-Za-z0-9.+:~_-]+",row["version"]) and row["arch"] in ("amd64","all")
            and re.fullmatch(r"[a-f0-9]{64}",row["sha256"]) and type(row["bytes"]) is int and 0<row["bytes"]<=512*1024**2
            and row["file"] not in files and row["package"] not in names,"ldr_closure_package")
        p=regular(bundle/row["file"],512*1024**2)
        check(p.stat().st_size==row["bytes"] and sha(p)==row["sha256"],"ldr_closure_digest")
        for f,k in (("Package","package"),("Version","version"),("Architecture","arch")):
            check(metadata(p,f)==row[k],"ldr_closure_metadata")
        names[row["package"]]=row["version"];files.add(row["file"]);total+=row["bytes"]
    check({p.name for p in bundle.iterdir()}==files and total<=3*1024**3,"ldr_closure_set")
    with tempfile.TemporaryDirectory(prefix=".solver-",dir=work) as t:
        root=Path(t)
        snap=root/"status";shutil.copyfile(status,snap)
        check(sha(snap)==lock["statusSha256"],"ldr_closure_status_changed")
        debs=root/"debs";debs.mkdir(mode=0o700)
        for row in lock["packages"]:
            p=debs/row["file"];shutil.copyfile(bundle/row["file"],p)
            check(sha(p)==row["sha256"],"ldr_closure_digest")
        result=solver(snap,sorted(debs.iterdir()),root)
        if result.returncode!=0:
            return {"status":"dependency-closure-blocked","code":"ldr_apt_solver_failed","readinessAuthorized":False}
        installed=[]
        for line in result.stdout.splitlines():
            if line.startswith("Remv "):
                return {"status":"dependency-closure-blocked","code":"ldr_apt_removal","readinessAuthorized":False}
            if line.startswith("Inst "):
                m=re.match(r"^Inst ([a-z0-9+.-]+)(?::amd64)?(?: \[([^\]]+)\])? \(([^ ]+)",line)
                check(m and names.get(m[1])==m[3],"ldr_apt_unpinned_resolution")
                check(not only_new or m[2] is None,"ldr_apt_base_package_change")
                installed.append(m[1])
        return {"status":"solver-closure-pass-on-supplied-snapshot","packages":len(names),"installCount":len(installed),
                "baseImageSha256":lock["baseImageSha256"],"statusSha256":lock["statusSha256"],
                "snapshotProvenanceVerified":False,"runtimeVerified":False,"readinessAuthorized":False}
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("lock","source-sha","bundle","status","workspace"):p.add_argument("--"+k,required=True)
    a=p.parse_args()
    try:
        lock=json.loads(regular(Path(a.lock),1024**2).read_text())
        result=run(lock,a.source_sha,a.bundle,a.status,a.workspace);print(json.dumps(result))
        return 2 if result["status"]=="dependency-closure-blocked" else 0
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_closure_failed","readinessAuthorized":False}))
        return 2
if __name__=="__main__":raise SystemExit(main())
