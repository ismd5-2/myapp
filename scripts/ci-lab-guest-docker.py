#!/usr/bin/env python3
"""Offline guest-only Docker input verifier and local daemon smoke.

Apply only in a freshly provisioned, disposable Full CI KVM guest. The caller
must supply a reviewed package closure and the boot-created disposable marker.
No remote Docker context, host socket, image pull, network or readiness write.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import time
import shutil

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
REQUIRED={"docker-ce","docker-ce-cli","containerd.io","docker-buildx-plugin","docker-compose-plugin"}
ENV={"PATH":"/usr/sbin:/usr/bin:/sbin:/bin","LANG":"C.UTF-8","HOME":"/nonexistent","DEBIAN_FRONTEND":"noninteractive"}
def check(ok,code):
    if not ok: raise ValueError(code)
def private(p):
    p=Path(p).absolute()
    s=p.lstat()
    check(p.resolve()==p and stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid() and not s.st_mode&0o077,"ldr_docker_private_dir")
    return p
def command(args,timeout=30):
    return subprocess.check_output(args,env=ENV,stderr=subprocess.PIPE,timeout=timeout,text=True).strip()
def validate(root,lock,expected):
    root=private(root)
    check(isinstance(lock,dict) and lock.get("schema")==1 and lock.get("repositoryId")==REPO
          and isinstance(expected,str) and re.fullmatch(r"[a-f0-9]{40}",expected)
          and lock.get("sourceSha")==expected and isinstance(lock.get("packages"),list)
          and 5<=len(lock["packages"])<=120,"ldr_docker_lock_invalid")
    packages=set();files=set();total=0;paths=[]
    for row in lock["packages"]:
        check(isinstance(row,dict) and set(row)=={"file","package","version","arch","sha256","bytes","source","depends"}
              and isinstance(row["package"],str) and re.fullmatch(r"[a-z0-9][a-z0-9+.-]+",row["package"])
              and isinstance(row["file"],str) and re.fullmatch(r"[A-Za-z0-9_+.~%:-]+\.deb",row["file"])
              and isinstance(row["version"],str) and re.fullmatch(r"[A-Za-z0-9.+:~_-]+",row["version"])
              and row["arch"] in ("amd64","all") and re.fullmatch(r"[a-f0-9]{64}",row["sha256"])
              and type(row["bytes"]) is int and 0<row["bytes"]<=512*1024**2
              and isinstance(row["depends"],str) and len(row["depends"])<=4096
              and row["file"] not in files and row["package"] not in packages,"ldr_docker_package_invalid")
        source=row["source"]
        check(isinstance(source,str) and re.fullmatch(r"https://(?:download\.docker\.com/linux/ubuntu|archive\.ubuntu\.com/ubuntu|security\.ubuntu\.com/ubuntu)/[A-Za-z0-9._/+~%-]+",source)
              and not any(p in (".","..") for p in source.split("/"))
              and (row["package"] not in REQUIRED or source.startswith("https://download.docker.com/linux/ubuntu/")),"ldr_docker_source_invalid")
        packages.add(row["package"]);files.add(row["file"]);total+=row["bytes"]
        p=root/row["file"];s=p.lstat()
        check(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_size==row["bytes"],"ldr_docker_package_file")
        with p.open("rb") as f:check(hashlib.file_digest(f,"sha256").hexdigest()==row["sha256"],"ldr_docker_package_digest")
        for field,k in (("Package","package"),("Version","version"),("Architecture","arch")):
            check(command(["dpkg-deb","-f",str(p),field])==row[k],"ldr_docker_package_metadata")
        paths.append(str(p))
    check(REQUIRED<=packages and total<=2*1024**3,"ldr_docker_package_set")
    check({p.name for p in root.iterdir()}==files,"ldr_docker_extra_package")
    return paths
def guest_guard(nonce):
    check(os.geteuid()==0 and re.fullmatch(r"[a-f0-9]{32}",nonce),"ldr_docker_guest_root")
    for file,value in (("/etc/ismd5-ci-isolated-runner","full-ci\n"),("/etc/ismd5-ci-ldr-disposable",nonce+"\n")):
        p=Path(file);s=p.lstat()
        check(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022 and p.read_text()==value,"ldr_docker_guest_marker")
    check(command(["systemd-detect-virt","--vm"]) in ("kvm","qemu"),"ldr_docker_vm_required")
    check(set(os.listdir("/sys/class/net"))=={"lo"},"ldr_docker_offline_guest_required")
    # Check actual filesystem types, not findmnt's filter exit status.
    mounts=command(["findmnt","-rn","-o","FSTYPE"]).splitlines()
    check(not any(x in ("9p","virtiofs","nfs","nfs4","cifs","fuse.sshfs") for x in mounts),"ldr_docker_host_mount")
    for p in ("/run/docker.sock","/var/run/docker.sock","/run/containerd/containerd.sock","/usr/sbin/policy-rc.d"):
        check(not os.path.lexists(p),"ldr_docker_existing_resource")
    for p in Path("/proc").iterdir():
        if p.name.isdigit():
            try:check((p/"comm").read_text().strip() not in ("dockerd","containerd"),"ldr_docker_existing_daemon")
            except (FileNotFoundError,PermissionError,ProcessLookupError):pass
def install_args(paths,simulate=False):
    return ["apt-get",*(["-s"] if simulate else ["-y"]),"--no-download","--no-install-recommends","install",*paths]
def daemon_args(work):
    return ["dockerd","--host","unix://"+str(work/"docker.sock"),"--data-root",str(work/"data"),
            "--exec-root",str(work/"exec"),"--pidfile",str(work/"dockerd.pid"),
            "--bridge","none","--iptables=false","--ip6tables=false","--ip-forward=false","--ip-masq=false",
            "--storage-driver","vfs","--config-file",str(work/"daemon.json")]
def smoke(paths,work,nonce):
    guest_guard(nonce)
    # Validate solver before mutation. Refuse to remove packages or install
    # packages not explicitly supplied by the reviewed offline bundle.
    plan=command(install_args(paths,True),60)
    check(not any(x.startswith("Remv ") for x in plan.splitlines()),"ldr_docker_solver_removal")
    offered={command(["dpkg-deb","-f",p,"Package"]) for p in paths}
    for line in plan.splitlines():
        if line.startswith("Inst "):
            check(line.split()[1].split(":")[0] in offered,"ldr_docker_dependency_missing")
    policy=Path("/usr/sbin/policy-rc.d")
    fd=os.open(policy,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o755)
    try:
        with os.fdopen(fd,"w") as f:f.write("#!/bin/sh\nexit 101\n")
        command(install_args(paths),180)
    finally:policy.unlink()
    guest_guard(nonce)
    (work/"daemon.json").write_text("{}\n")
    env={**ENV,"DOCKER_CONFIG":str(work/"client")}
    (work/"client").mkdir(mode=0o700)
    with (work/"dockerd.log").open("xb") as log:
        proc=subprocess.Popen(daemon_args(work),env=env,stdout=log,stderr=subprocess.STDOUT,stdin=subprocess.DEVNULL)
    try:
        cli=["docker","--host","unix://"+str(work/"docker.sock")]
        deadline=time.monotonic()+60
        while time.monotonic()<deadline:
            check(proc.poll() is None,"ldr_docker_daemon_failed")
            if (work/"docker.sock").is_socket():
                try:
                    version=subprocess.check_output(cli+["version","--format","{{.Server.Version}}"],env=env,stderr=subprocess.PIPE,text=True,timeout=5).strip()
                    if version:break
                except subprocess.SubprocessError:pass
            time.sleep(.5)
        else:raise ValueError("ldr_docker_daemon_timeout")
        result=json.loads(subprocess.check_output(cli+["info","--format","{{json .}}"],env=env,stderr=subprocess.PIPE,text=True,timeout=15))
        check(result.get("DockerRootDir")==str(work/"data") and result.get("Driver")=="vfs","ldr_docker_daemon_scope")
        compose=subprocess.check_output(cli+["compose","version","--short"],env=env,stderr=subprocess.PIPE,text=True,timeout=15).strip()
        check(bool(compose),"ldr_docker_compose_missing")
        return {"status":"offline-guest-docker-daemon-smoke-pass","serverVersion":version,"composeVersion":compose,
                "containersTested":False,"readinessAuthorized":False}
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:proc.wait(timeout=20)
            except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=5)
def run(lock,expected,bundle,workspace,nonce=None,apply=False):
    work=private(workspace)
    check(not any(work.iterdir()),"ldr_docker_workspace_not_empty")
    paths=validate(bundle,lock,expected)
    check(private(bundle)!=work and private(bundle) not in work.parents and work not in private(bundle).parents,"ldr_docker_workspace_overlap")
    if not apply:return {"status":"verified-docker-inputs-plan-only","packages":len(paths),"readinessAuthorized":False}
    return smoke(paths,work,nonce or "")
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("lock","source-sha","bundle","workspace"):p.add_argument("--"+k,required=True)
    p.add_argument("--nonce");p.add_argument("--apply",action="store_true")
    a=p.parse_args()
    try:
        file=Path(a.lock)
        check(file.is_file() and not file.is_symlink() and file.stat().st_size<=1024**2,"ldr_docker_lock_invalid")
        print(json.dumps(run(json.loads(file.read_text()),a.source_sha,a.bundle,a.workspace,a.nonce,a.apply)))
        return 0
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_docker_probe_failed","readinessAuthorized":False}))
        return 2
if __name__=="__main__":raise SystemExit(main())
