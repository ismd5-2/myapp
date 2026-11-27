#!/usr/bin/env python3
"""Offline, unregistered Admission guest rehearsal from a signed Ubuntu image.

Only runs an explicitly requested disposable KVM guest. No NIC, host mounts,
SSH, registration token, service installation, production access or readiness.
"""
import argparse
import hashlib
import grp
import pwd
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import uuid

REPO=1414460988
KEYRING="/usr/share/keyrings/ubuntu-cloudimage-keyring.gpg"
IMAGE="ubuntu-24.04-server-cloudimg-amd64.img"
TOOLS=("runner.tar.gz","node.tar.xz","gh.tar.gz")
MIN_FREE=20*1024**3

def check(ok,code):
    if not ok:
        raise ValueError(code)

def private(p):
    p=Path(p).absolute()
    s=p.lstat()
    check(p.resolve()==p and p.is_dir() and not p.is_symlink() and s.st_uid==os.geteuid()
          and not s.st_mode&0o077 and re.fullmatch(r"/[A-Za-z0-9_./-]+",str(p)),"ldr_private_workspace")
    return p

def sha(p):
    check(p.is_file() and not p.is_symlink() and p.stat().st_nlink==1,"ldr_input_invalid")
    with p.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()

def command(args,seconds=60):
    r=subprocess.run(args,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=seconds)
    return r.stdout

def signed_image(source,release,digest):
    check(re.fullmatch(r"\d{8}",release) and re.fullmatch(r"[a-f0-9]{64}",digest),"ldr_image_pin_invalid")
    source=private(source)
    for name in ("SHA256SUMS","SHA256SUMS.gpg",IMAGE):
        check((source/name).is_file() and not (source/name).is_symlink(),"ldr_image_missing")
    command(["gpgv","--keyring",KEYRING,str(source/"SHA256SUMS.gpg"),str(source/"SHA256SUMS")])
    lines=[x.split()[0] for x in (source/"SHA256SUMS").read_text().splitlines()
           if re.fullmatch(r"[a-f0-9]{64} [ *]"+re.escape(IMAGE),x)]
    check(lines==[digest] and sha(source/IMAGE)==digest,"ldr_image_digest_mismatch")
    info=json.loads(command(["qemu-img","info","--output=json",str(source/IMAGE)]))
    check(info["format"]=="qcow2" and not info.get("backing-filename")
          and not info.get("encrypted") and 0<info["virtual-size"]<=20*1024**3,"ldr_image_format_invalid")
    return source/IMAGE

def host_check(work):
    check(os.geteuid()==0 and Path("/dev/kvm").exists(),"ldr_kvm_unavailable")
    mem=int(re.search(r"^MemAvailable:\s+(\d+) kB",Path("/proc/meminfo").read_text(),re.M).group(1))
    check(mem>=4096*1024 and (os.cpu_count() or 0)>=2 and shutil.disk_usage(work).free>=MIN_FREE,"ldr_capacity")
    for p in Path("/proc").iterdir():
        if p.name.isdigit():
            try:
                check(not (p/"comm").read_text().startswith("qemu-system"),"ldr_guest_slot_busy")
            except (FileNotFoundError,ProcessLookupError,PermissionError):
                pass

def qemu_args(work):
    return ["qemu-system-x86_64","-no-user-config","-nodefaults",
            "-machine","q35,accel=kvm","-cpu","host","-smp","2","-m","2048",
            "-display","none","-monitor","none","-nic","none","-no-reboot",
            "-sandbox","on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny",
            "-drive",f"file={work/'disk.qcow2'},format=qcow2,if=virtio",
            "-drive",f"file={work/'seed.img'},format=raw,if=virtio,readonly=on",
            "-drive",f"file={work/'tools.iso'},format=raw,if=virtio,readonly=on",
            "-serial",f"file:{work/'serial.log'}","-boot","order=c"]

def isolated_uid():
    # Never add a user or grant KVM to existing service accounts.
    uid=64931
    try:
        pwd.getpwuid(uid)
    except KeyError:
        pass
    else:
        raise ValueError("ldr_probe_uid_in_use")
    try:
        grp.getgrgid(uid)
    except KeyError:
        pass
    else:
        raise ValueError("ldr_probe_gid_in_use")
    for p in Path("/proc").iterdir():
        if p.name.isdigit():
            try:
                check(p.stat().st_uid!=uid,"ldr_probe_uid_in_use")
            except (FileNotFoundError,ProcessLookupError,PermissionError):
                pass
    return uid,grp.getgrnam("kvm").gr_gid

def cleanup_workspace(work):
    # Restore ownership after the subprocess has exited. Never follow links.
    fd=os.open(work,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        os.fchown(fd,0,0)
        os.fchmod(fd,0o700)
        for name in ("base.qcow2","disk.qcow2","seed.img","tools.iso","serial.log"):
            try:
                os.chown(name,0,0,dir_fd=fd,follow_symlinks=False)
            except FileNotFoundError:
                pass
        for name in ("disk.qcow2","base.qcow2"):
            try:
                os.unlink(name,dir_fd=fd)
            except FileNotFoundError:
                pass
    finally:
        os.close(fd)

def cloud_config(nonce,expected):
    check(re.fullmatch(r"[a-f0-9]{32}",nonce) and re.fullmatch(r"[a-f0-9]{40}",expected),"ldr_probe_identity")
    script="""#!/bin/bash
set -euo pipefail
umask 077
exec 3>/dev/ttyS0
trap 'echo LDR_OFFLINE_FAILURE >&3; systemctl poweroff --no-block || true' ERR
test "$(cat /etc/quangit-ci-isolated-runner)" = admission
test "$(id -u ldr-runner)" != 0
test -z "$(ip -o link show | grep -v ' lo:' || true)"
test ! -S /var/run/docker.sock
test ! -S /run/docker.sock
if runuser -u ldr-runner -- sudo -n true >/dev/null 2>&1; then exit 1; fi
mkdir -p /mnt/ldrtools
mount -o ro,nosuid,nodev,noexec /dev/disk/by-label/LDRTOOLS /mnt/ldrtools
install -d -m 700 -o ldr-runner -g ldr-runner /home/ldr-runner/archives /home/ldr-runner/prefix
for f in runner.tar.gz node.tar.xz gh.tar.gz; do
  install -m 600 -o ldr-runner -g ldr-runner /mnt/ldrtools/$f /home/ldr-runner/archives/$f
done
runuser -u ldr-runner -- env -i HOME=/home/ldr-runner PATH=/usr/bin:/bin python3 -B /mnt/ldrtools/ci-lab-toolchain.py --lock /mnt/ldrtools/lock.json --source-sha EXPECTED --archives /home/ldr-runner/archives --prefix /home/ldr-runner/prefix --apply
base=$(find /home/ldr-runner/prefix -mindepth 1 -maxdepth 1 -type d -name 'toolchain-*')
test -n "$base"
node=$(find "$base/node" -path '*/bin/node' -type f)
gh=$(find "$base/gh" -path '*/bin/gh' -type f)
runuser -u ldr-runner -- env -i HOME=/home/ldr-runner PATH=/usr/bin:/bin "$node" --version >&3
runuser -u ldr-runner -- env -i HOME=/home/ldr-runner PATH=/usr/bin:/bin GH_CONFIG_DIR=/home/ldr-runner "$gh" --version >&3
runuser -u ldr-runner -- env -i HOME=/home/ldr-runner PATH=/usr/bin:/bin "$base/runner/bin/Runner.Listener" --version >&3
test ! -e "$base/runner/.runner"
test ! -e "$base/runner/.credentials"
echo 'LDR_OFFLINE_PASS NONCE' >&3
sync
systemctl poweroff --no-block
""".replace("NONCE",nonce).replace("EXPECTED",expected)
    return {"users":[{"name":"ldr-runner","lock_passwd":True,"shell":"/bin/bash","sudo":False}],
            "disable_root":True,"ssh_pwauth":False,"ssh_deletekeys":True,
            "package_update":False,"package_upgrade":False,
            "write_files":[{"path":"/etc/quangit-ci-isolated-runner","permissions":"0644","content":"admission\n"},
                           {"path":"/usr/local/sbin/ldr-offline-probe","permissions":"0700","content":script}],
            "runcmd":[["/usr/local/sbin/ldr-offline-probe"]]}

def probe(args):
    source=private(args.image_dir)
    work=private(args.work)
    check(not any(work.iterdir()),"ldr_workspace_not_empty")
    check(source!=work and source not in work.parents and work not in source.parents,"ldr_workspace_overlap")
    image=signed_image(source,args.release,args.digest)
    if not args.apply:
        return {"status":"signed-image-verified-plan-only","role":"admission","readinessAuthorized":False}
    host_check(work)
    archives=private(args.archives)
    lock=json.loads(Path(args.lock).read_text())
    # Reuse the same checked release-pin contract as the materializer.
    import importlib.util
    spec=importlib.util.spec_from_file_location("toolchain",Path(__file__).with_name("ci-lab-toolchain.py"))
    tool=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    rows=tool.lock_rows(lock,args.source_sha)
    for row in rows:
        check(sha(archives/tool.FILES[row["id"]])==row["sha256"],"ldr_tool_digest_mismatch")
    nonce=uuid.uuid4().hex
    started=time.monotonic()
    # ISO includes only reviewed public tools, pinned lock and recovery script.
    with tempfile.TemporaryDirectory(prefix="iso-",dir=work) as td:
        stage=Path(td)
        for name in TOOLS:
            shutil.copyfile(archives/name,stage/name)
        for row in rows:
            check(sha(stage/tool.FILES[row["id"]])==row["sha256"],"ldr_tool_digest_mismatch")
        shutil.copyfile(Path(__file__).with_name("ci-lab-toolchain.py"),stage/"ci-lab-toolchain.py")
        (stage/"lock.json").write_text(json.dumps(lock))
        command(["genisoimage","-quiet","-r","-J","-V","LDRTOOLS","-file-mode","0444","-dir-mode","0555","-o",str(work/"tools.iso"),str(stage)],120)
    (work/"user-data").write_text("#cloud-config\n"+json.dumps(cloud_config(nonce,args.source_sha))+"\n")
    (work/"meta-data").write_text("instance-id: ldr-"+nonce+"\nlocal-hostname: ldr-offline\ndsmode: local\n")
    (work/"network-config").write_text("version: 2\nethernets: {}\n")
    command(["cloud-localds","-N",str(work/"network-config"),str(work/"seed.img"),str(work/"user-data"),str(work/"meta-data")])
    # Copy the verified base into the disposable private workspace so QEMU
    # need not traverse any existing root-only directory.
    check(work.parent==Path("/tmp"),"ldr_probe_workspace_parent")
    base=work/"base.qcow2"
    shutil.copyfile(image,base)
    check(sha(base)==args.digest,"ldr_image_digest_mismatch")
    base.chmod(0o400)
    command(["qemu-img","create","-f","qcow2","-F","qcow2","-b",str(base),str(work/"disk.qcow2"),"12G"])
    host_check(work)
    uid,kvm=isolated_uid()
    owned=[work/n for n in ("base.qcow2","disk.qcow2","seed.img","tools.iso")]
    try:
        for p in owned:
            os.chown(p,uid,uid)
        os.chown(work,uid,uid)
        r=subprocess.run(["setpriv","--reuid",str(uid),"--regid",str(uid),"--groups",str(kvm),
                          "--no-new-privs","--",*qemu_args(work)],
                         stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=240,
                         env={"PATH":"/usr/bin:/bin","HOME":"/nonexistent","LANG":"C"})
        (work/"qemu-error.log").write_bytes(("exit="+str(r.returncode)+"\n").encode()+r.stderr[:65536])
        check(r.returncode==0,"ldr_guest_exit_failed")
        log=(work/"serial.log").read_bytes()[-4*1024*1024:].decode("utf8","replace")
        check("LDR_OFFLINE_PASS "+nonce in log.splitlines(),"ldr_guest_proof_missing")
        return {"status":"offline-admission-guest-pass","elapsedSeconds":round(time.monotonic()-started,2),
                "role":"admission","sourceSha":args.source_sha,"imageSha256":args.digest,"readinessAuthorized":False}
    finally:
        cleanup_workspace(work)

def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    for key in ("image-dir","release","digest","archives","lock","source-sha","work"):
        p.add_argument("--"+key,required=True)
    p.add_argument("--apply",action="store_true")
    try:
        print(json.dumps(probe(p.parse_args())))
        return 0
    except (OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_guest_probe_failed"}))
        return 2
if __name__=="__main__":
    raise SystemExit(main())
