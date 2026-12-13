#!/usr/bin/env python3
"""Fresh synthetic MongoDB and Redis smoke fixture, ONLY inside offline UI guest.

Native binaries must be independently reviewed and provisioned from pinned inputs.
No host Docker, existing database, production configuration, network or daemon service.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import socket
import stat
import subprocess
import time
import uuid

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
NAMES=("mongod","mongosh","redis-server","redis-cli")
ENV={"PATH":"/usr/bin:/bin","LANG":"C.UTF-8","HOME":"/nonexistent"}

def check(ok,code):
    if not ok: raise ValueError(code)

def private(p):
    p=Path(p).absolute()
    s=p.lstat()
    check(p.resolve()==p and stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid()
          and not s.st_mode&0o077,"ldr_fixture_private_dir")
    return p

def validate(lock,expected):
    check(isinstance(lock,dict) and lock.get("schema")==1 and lock.get("repositoryId")==REPO
          and isinstance(expected,str) and re.fullmatch(r"[a-f0-9]{40}",expected)
          and lock.get("sourceSha")==expected and isinstance(lock.get("binaries"),list)
          and len(lock["binaries"])==len(NAMES),"ldr_fixture_lock_invalid")
    result={}
    for r in lock["binaries"]:
        check(isinstance(r,dict) and set(r)=={"name","version","sha256","source"}
              and r["name"] in NAMES and r["name"] not in result
              and isinstance(r["version"],str) and re.fullmatch(r"[A-Za-z0-9.+:~_-]{1,80}",r["version"])
              and isinstance(r["sha256"],str) and re.fullmatch(r"[a-f0-9]{64}",r["sha256"])
              and isinstance(r["source"],str) and re.fullmatch(r"https://(?:fastdl\.mongodb\.org|downloads\.mongodb\.com|repo\.mongodb\.org|archive\.ubuntu\.com|security\.ubuntu\.com|download\.redis\.io|packages\.redis\.io)/[A-Za-z0-9._/+~%-]+",r["source"])
              and not any(x in (".","..") for x in r["source"].split("/")),"ldr_fixture_pin_invalid")
        result[r["name"]]=r
    return result

def verified_binaries(root,lock,expected):
    root=private(root)
    rows=validate(lock,expected)
    result={}
    for name in NAMES:
        p=root/name
        s=p.lstat()
        check(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_uid==os.geteuid()
              and not s.st_mode&0o077 and s.st_mode&0o100 and 0<s.st_size<=1024**3,"ldr_fixture_binary_invalid")
        with p.open("rb") as f:
            h=hashlib.file_digest(f,"sha256").hexdigest()
        check(h==rows[name]["sha256"],"ldr_fixture_binary_digest")
        result[name]=str(p)
    return result

def guest_guard():
    check(os.geteuid()!=0,"ldr_fixture_nonroot")
    marker=Path("/etc/ismd5-ci-isolated-runner")
    s=marker.lstat()
    check(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022
          and marker.read_text()=="ui\n","ldr_fixture_ui_guest_required")
    virt=subprocess.check_output(["systemd-detect-virt","--vm"],text=True,timeout=10).strip()
    check(virt in ("kvm","qemu") and set(os.listdir("/sys/class/net"))=={"lo"},"ldr_fixture_offline_vm_required")
    check(not any(Path(p).exists() for p in ("/run/docker.sock","/var/run/docker.sock")),"ldr_fixture_docker_forbidden")

def port_free(port):
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1",port))
        return s.getsockname()[1]

def commands(bins,work,mongo,redis):
    check(type(mongo)is int and type(redis)is int and 1024<=mongo<=65535
          and 1024<=redis<=65535 and mongo!=redis,"ldr_fixture_ports_invalid")
    return [
        [bins["mongod"],"--dbpath",str(work/"mongo"),"--bind_ip","127.0.0.1","--port",str(mongo),
         "--nounixsocket","--wiredTigerCacheSizeGB","0.25"],
        [bins["redis-server"],"--bind","127.0.0.1","--port",str(redis),"--protected-mode","yes",
         "--save","","--appendonly","no","--daemonize","no","--dir",str(work/"redis"),"--maxmemory","64mb","--maxmemory-policy","noeviction"]
    ]

def owns_listener(pid,port):
    # Verify the listening socket belongs to the exact child we created, before
    # sending any test queries. Never probe a listener owned by another process.
    inodes=set()
    for line in Path("/proc/net/tcp").read_text().splitlines()[1:]:
        cols=line.split()
        if len(cols)>9 and cols[1]==f"0100007F:{port:04X}" and cols[3]=="0A":
            inodes.add("socket:["+cols[9]+"]")
    try:
        return any(os.readlink(p) in inodes for p in Path(f"/proc/{pid}/fd").iterdir())
    except (FileNotFoundError,PermissionError):
        return False

def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        try: proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill();proc.wait(timeout=5)

def wait_ready(proc,port):
    end=time.monotonic()+60
    while time.monotonic()<end:
        check(proc.poll() is None,"ldr_fixture_daemon_failed")
        if owns_listener(proc.pid,port): return
        time.sleep(.25)
    raise ValueError("ldr_fixture_timeout")

def run_client(args):
    return subprocess.check_output(args,env=ENV,stderr=subprocess.PIPE,text=True,timeout=20).strip()

def probe(lock,expected,binary_dir,workspace,apply=False):
    validate(lock,expected)
    work=private(workspace)
    check(not any(work.iterdir()),"ldr_fixture_workspace_not_empty")
    bins=verified_binaries(binary_dir,lock,expected)
    if not apply:
        return {"status":"fixture-plan-only","role":"ui","verifiedBinaries":len(bins),
                "readinessAuthorized":False}
    guest_guard()
    # All writes remain in a new private disposable guest directory.
    mongo=port_free(0);redis=port_free(0)
    check(mongo!=redis,"ldr_fixture_ports_invalid")
    (work/"mongo").mkdir(mode=0o700)
    (work/"redis").mkdir(mode=0o700)
    nonce=uuid.uuid4().hex
    procs=[]
    try:
        for name,cmd,port in zip(("mongo","redis"),commands(bins,work,mongo,redis),(mongo,redis)):
            with (work/(name+".log")).open("xb") as log:
                proc=subprocess.Popen(cmd,env=ENV,stdout=log,stderr=subprocess.STDOUT,
                                      stdin=subprocess.DEVNULL,cwd=work,start_new_session=True)
            procs.append(proc)
            wait_ready(proc,port)
        check(owns_listener(procs[0].pid,mongo) and owns_listener(procs[1].pid,redis),"ldr_fixture_listener_changed")
        js=("const d=db.getSiblingDB('ldr_fixture_"+nonce+"');"
            "if(d.runCommand({ping:1}).ok!==1)quit(2);"
            "if(!d.samples.insertOne({_id:'"+nonce+"',value:42}).acknowledged)quit(3);"
            "if(d.samples.findOne({_id:'"+nonce+"'}).value!==42)quit(4);print('LDR_MONGO_OK')")
        out=run_client([bins["mongosh"],"--norc","--quiet",f"mongodb://127.0.0.1:{mongo}/?directConnection=true&serverSelectionTimeoutMS=5000","--eval",js])
        check("LDR_MONGO_OK" in out.splitlines(),"ldr_mongo_fixture_failed")
        check(owns_listener(procs[1].pid,redis),"ldr_fixture_listener_changed")
        redis_cmd=[bins["redis-cli"],"-h","127.0.0.1","-p",str(redis),"--raw"]
        check(run_client(redis_cmd+["PING"])=="PONG","ldr_redis_ping_failed")
        check(run_client(redis_cmd+["SET","ldr:"+nonce,"42"])=="OK"
              and run_client(redis_cmd+["GET","ldr:"+nonce])=="42","ldr_redis_fixture_failed")
        return {"status":"offline-ui-native-fixture-pass","mongo":True,"redis":True,
                "readinessAuthorized":False}
    finally:
        for p in reversed(procs): stop(p)

def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("lock","source-sha","binaries","workspace"):p.add_argument("--"+k,required=True)
    p.add_argument("--apply",action="store_true")
    a=p.parse_args()
    try:
        file=Path(a.lock)
        check(file.is_file() and not file.is_symlink() and file.stat().st_size<=1024**2,"ldr_fixture_lock_invalid")
        print(json.dumps(probe(json.loads(file.read_text()),a.source_sha,a.binaries,a.workspace,a.apply)))
        return 0
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_fixture_probe_failed","readinessAuthorized":False}))
        return 2
if __name__=="__main__":raise SystemExit(main())
