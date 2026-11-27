#!/usr/bin/env python3
"""Export only dpkg package status from a disposable signed-image offline guest.
No host filesystem mounts, package installs, credentials or runner registration.
Requires the existing Admission lifecycle lock; does not modify its journal.
"""
import argparse
import base64
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import time
import uuid

spec=importlib.util.spec_from_file_location("guest",Path(__file__).with_name("ci-lab-guest-probe.py"))
g=importlib.util.module_from_spec(spec);spec.loader.exec_module(g)
MAX=4*1024**2
LIFE=Path("/var/lib/quangit-ci-admission/lifecycle")
VM=Path("/var/lib/quangit-ci-admission/vm")
def check(ok,code):
    if not ok:raise ValueError(code)
def config(nonce):
    check(re.fullmatch(r"[a-f0-9]{32}",nonce),"ldr_status_nonce")
    script="""set -eu
umask 077
exec 3>/dev/ttyS1
test -z "$(ip -o link show | grep -v ' lo:' || true)"
test ! -S /run/docker.sock
test -s /var/lib/dpkg/status
test "$(wc -c < /var/lib/dpkg/status)" -le 4194304
h=$(sha256sum /var/lib/dpkg/status | cut -d' ' -f1)
printf 'LDR_STATUS NONCE %s ' "$h" >&3
base64 -w0 /var/lib/dpkg/status >&3
printf '\\nLDR_STATUS_END NONCE\\n' >&3
sync
systemctl poweroff --no-block
""".replace("NONCE",nonce)
    return {"users":[],"disable_root":True,"ssh_pwauth":False,"ssh_deletekeys":True,
            "package_update":False,"package_upgrade":False,"bootcmd":[["bash","-c",script]]}
def parse(raw,nonce):
    check(len(raw)<=6*1024**2,"ldr_status_serial_size")
    lines=raw.splitlines()
    prefix=("LDR_STATUS "+nonce+" ").encode()
    rows=[x for x in lines if x.startswith(prefix)]
    check(len(rows)==1 and lines.count(("LDR_STATUS_END "+nonce).encode())==1,"ldr_status_proof_missing")
    parts=rows[0].split(b" ",3)
    check(len(parts)==4 and re.fullmatch(rb"[a-f0-9]{64}",parts[2]),"ldr_status_proof_invalid")
    payload=base64.b64decode(parts[3],validate=True)
    check(0<len(payload)<=MAX and hashlib.sha256(payload).hexdigest().encode()==parts[2],"ldr_status_digest")
    check(b"\x00" not in payload and b"Package: " in payload and b"Status: install ok installed" in payload,"ldr_status_format")
    payload.decode("utf8")
    return payload
def safe_read(p,limit):
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,"rb") as f:
        s=os.fstat(f.fileno())
        check(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and 0<s.st_size<=limit,"ldr_status_file_invalid")
        data=f.read(limit+1)
        check(len(data)==s.st_size,"ldr_status_file_changed")
        return data
def lifecycle_lock():
    g.private(LIFE)
    fd=os.open(LIFE/"lock",os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        s=os.fstat(fd)
        check(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_uid==0 and not s.st_mode&0o077,"ldr_status_lock_invalid")
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        check({p.name for p in LIFE.iterdir()}=={"lock"} and not os.path.lexists(VM/"disk.qcow2"),"ldr_status_existing_lifecycle")
        r=subprocess.run(["systemctl","is-active","quangit-ci-admission-vm.service"],capture_output=True,text=True,timeout=10)
        check(r.stdout.strip()=="inactive","ldr_status_existing_vm")
        return fd
    except:
        os.close(fd);raise
def probe(a):
    work=g.private(a.work)
    check(work.parent==Path("/tmp") and not any(work.iterdir()),"ldr_status_workspace")
    image=g.signed_image(a.image_dir,a.release,a.digest)
    if not a.apply:return {"status":"signed-image-status-export-plan","readinessAuthorized":False}
    lock=lifecycle_lock()
    started=time.monotonic()
    try:
        g.host_check(work,"admission")
        uid,kvm=g.isolated_uid()
        nonce=uuid.uuid4().hex
        (work/"user-data").write_text("#cloud-config\n"+json.dumps(config(nonce))+"\n")
        (work/"meta-data").write_text("instance-id: ldr-status-"+nonce+"\nlocal-hostname: ldr-status\ndsmode: local\n")
        (work/"network-config").write_text("version: 2\nethernets: {}\n")
        g.command(["cloud-localds","-N",str(work/"network-config"),str(work/"seed.img"),str(work/"user-data"),str(work/"meta-data")])
        shutil.copyfile(image,work/"base.qcow2")
        check(g.sha(work/"base.qcow2")==a.digest,"ldr_image_digest_mismatch")
        g.command(["qemu-img","create","-f","qcow2","-F","qcow2","-b",str(work/"base.qcow2"),str(work/"disk.qcow2"),"8G"])
        # QEMU can traverse the directory but cannot create/replace files.
        # Base/seed root-owned, only disk and explicit serial files writable.
        for name in ("base.qcow2","seed.img"):
            p=work/name;os.chown(p,0,uid);p.chmod(0o440)
        for name in ("disk.qcow2","serial.log","snapshot.log"):
            p=work/name
            if name!="disk.qcow2":p.touch(mode=0o600,exist_ok=False)
            os.chown(p,uid,uid);p.chmod(0o600)
        g.host_check(work,"admission")
        os.chown(work,0,uid);work.chmod(0o710)
        try:
            args=["qemu-system-x86_64","-no-user-config","-nodefaults","-machine","q35,accel=kvm","-cpu","host","-smp","2","-m","2048","-display","none","-monitor","none","-nic","none","-no-reboot","-sandbox","on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny","-drive",f"file={work/'disk.qcow2'},format=qcow2,if=virtio","-drive",f"file={work/'seed.img'},format=raw,if=virtio,readonly=on","-serial",f"file:{work/'serial.log'}","-serial",f"file:{work/'snapshot.log'}","-boot","order=c"]
            r=subprocess.run(["setpriv","--reuid",str(uid),"--regid",str(uid),"--groups",str(kvm),"--no-new-privs","--",*args],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=240,env={"PATH":"/usr/bin:/bin","HOME":"/nonexistent","LANG":"C"})
        finally:
            os.chown(work,0,0);work.chmod(0o700)
        (work/"qemu-error.log").write_bytes(r.stderr[:65536])
        check(r.returncode==0,"ldr_status_guest_exit")
        raw=safe_read(work/"snapshot.log",6*1024**2)
        payload=parse(raw,nonce)
        with (work/"base-status").open("xb") as f:f.write(payload);f.flush();os.fsync(f.fileno())
        result={"schema":1,"repositoryId":1414460988,"status":"offline-signed-image-boot-status-exported","imageSha256":a.digest,"release":a.release,"statusSha256":hashlib.sha256(payload).hexdigest(),"statusBytes":len(payload),"elapsedSeconds":round(time.monotonic()-started,2),"independentHost":False,"readinessAuthorized":False}
        (work/"receipt.json").write_text(json.dumps(result,indent=2)+"\n")
        return result
    finally:
        os.chown(work,0,0);work.chmod(0o700)
        for name in ("serial.log","snapshot.log","seed.img"):
            p=work/name
            if p.exists():os.chown(p,0,0,follow_symlinks=False);p.chmod(0o600)
        for name in ("disk.qcow2","base.qcow2"):
            (work/name).unlink(missing_ok=True)
        os.close(lock)
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("image-dir","release","digest","work"):p.add_argument("--"+k,required=True)
    p.add_argument("--apply",action="store_true")
    try:print(json.dumps(probe(p.parse_args())));return 0
    except (OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_status_export_failed","readinessAuthorized":False}));return 2
if __name__=="__main__":raise SystemExit(main())
