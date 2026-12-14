#!/usr/bin/env python3
"""Export only dpkg package status from a disposable signed-image offline guest.
No host filesystem mounts, package installs, credentials or runner registration.
Requires the existing Admission lifecycle lock; does not modify its journal.
"""
import argparse
import base64
import hashlib
import importlib.util
import json
import os
# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
from pathlib import Path
import re
import shutil
import signal
import subprocess
import time
import uuid

spec=importlib.util.spec_from_file_location("guest",Path(__file__).with_name("ci-lab-guest-probe.py"))
g=importlib.util.module_from_spec(spec);spec.loader.exec_module(g)
MAX=4*1024**2
MEDIA = ("base.qcow2", "seed.img")
SERIAL = ("serial.log", "snapshot.log")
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
def probe(a):
    work=g.private(a.work)
    check(work.parent==Path("/tmp") and not any(work.iterdir()),"ldr_status_workspace")
    image=g.signed_image(a.image_dir,a.release,a.digest)
    if not a.apply:return {"status":"signed-image-status-export-plan","readinessAuthorized":False}
    started=time.monotonic()
    with g.host.lifecycle_slot() as slot:
        g.host_check(work,"admission")
        nonce=uuid.uuid4().hex
        try:
            (work/"user-data").write_text("#cloud-config\n"+json.dumps(config(nonce))+"\n")
            (work/"meta-data").write_text("instance-id: ldr-status-"+nonce+"\nlocal-hostname: ldr-status\ndsmode: local\n")
            (work/"network-config").write_text("version: 2\nethernets: {}\n")
            g.command(["cloud-localds","-N",str(work/"network-config"),str(work/"seed.img"),str(work/"user-data"),str(work/"meta-data")])
            shutil.copyfile(image,work/"base.qcow2")
            check(g.sha(work/"base.qcow2")==a.digest,"ldr_image_digest_mismatch")
            g.command(["qemu-img","create","-f","qcow2","-F","qcow2","-b",str(work/"base.qcow2"),str(work/"disk.qcow2"),"8G"])
            uid, kvm = g.isolated_uid()
        except BaseException:
            g.host.cleanup_workspace(work, MEDIA, SERIAL)
            raise
        args = g.qemu_args(work, tools=False, serial_names=SERIAL)

        def check_launch():
            slot()
            g.host_check(work, "admission")

        code = g.host.run_guest(work, uid, kvm, args, 240, MEDIA, SERIAL, check_launch)
        check(code==0,"ldr_status_guest_exit")
        payload = parse(g.host.read_evidence(work, "snapshot.log", 6 * 1024**2), nonce)
        with (work/"base-status").open("xb") as f:f.write(payload);f.flush();os.fsync(f.fileno())
        result={"schema":1,"repositoryId":REPO,"status":"offline-signed-image-boot-status-exported","imageSha256":a.digest,"release":a.release,"statusSha256":hashlib.sha256(payload).hexdigest(),"statusBytes":len(payload),"elapsedSeconds":round(time.monotonic()-started,2),"independentHost":False,"readinessAuthorized":False}
        with (work/"receipt.json").open("x") as f:
            f.write(json.dumps(result,indent=2)+"\n")
        return result
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("image-dir","release","digest","work"):p.add_argument("--"+k,required=True)
    p.add_argument("--apply",action="store_true")
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, g.host.interrupted)
    try:print(json.dumps(probe(p.parse_args())));return 0
    except (OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_status_export_failed","readinessAuthorized":False}));return 2
if __name__=="__main__":raise SystemExit(main())
