#!/usr/bin/env python3
"""Offline, unregistered Admission/UI/Full CI daemon rehearsal from a signed Ubuntu image.

Only runs an explicitly requested disposable KVM guest. No NIC, host mounts,
SSH, registration token, host service installation, production access or readiness.
"""
import argparse
import hashlib
import importlib.util
import grp
import pwd
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
import time
import uuid

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO = int(_repository_id)
KEYRING="/usr/share/keyrings/ubuntu-cloudimage-keyring.gpg"
IMAGE="ubuntu-24.04-server-cloudimg-amd64.img"
RELEASE_CHANGELOG = re.compile(
    r"[a-f0-9]{64} [ *]" + re.escape(IMAGE.removesuffix(".img"))
    + r"\.release\.\d{8}\.(\d{8})\.image_changelog\.json"
)
TOOLS=("runner.tar.gz","node.tar.xz","gh.tar.gz")
MIN_FREE=20*1024**3
PROFILES={"admission":(2,2048,20,12,240),"ui":(2,3072,30,20,480),"full-ci":(4,6144,50,30,660)}

def sibling(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


host = sibling("ci-lab-guest-host")
MEDIA = ("base.qcow2", "seed.img", "tools.iso")
SERIAL = ("serial.log",)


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
    lines = (source/"SHA256SUMS").read_text().splitlines()
    # The directory name and CLI argument are unsigned. The official release
    # changelog name in the same signed manifest includes the new build date.
    releases = [match[1] for line in lines if (match := RELEASE_CHANGELOG.fullmatch(line))]
    check(releases == [release], "ldr_image_release_mismatch")
    digests = [line.split()[0] for line in lines if re.fullmatch(r"[a-f0-9]{64} [ *]"+re.escape(IMAGE),line)]
    check(digests==[digest] and sha(source/IMAGE)==digest,"ldr_image_digest_mismatch")
    info=json.loads(command(["qemu-img","info","--output=json",str(source/IMAGE)]))
    check(info["format"]=="qcow2" and not info.get("backing-filename")
          and not info.get("encrypted") and 0<info["virtual-size"]<=20*1024**3,"ldr_image_format_invalid")
    return source/IMAGE

def host_check(work,role="admission"):
    check(os.geteuid()==0 and Path("/dev/kvm").exists(),"ldr_kvm_unavailable")
    mem=int(re.search(r"^MemAvailable:\s+(\d+) kB",Path("/proc/meminfo").read_text(),re.M).group(1))
    check(role in PROFILES,"ldr_role_invalid")
    cpu,ram,disk,_,_=PROFILES[role]
    check(mem>=(ram+2048)*1024 and (os.cpu_count() or 0)>=cpu and shutil.disk_usage(work).free>=disk*1024**3,"ldr_capacity")
    for p in Path("/proc").iterdir():
        if p.name.isdigit():
            try:
                check(not (p/"comm").read_text().startswith("qemu-system"),"ldr_guest_slot_busy")
            except (FileNotFoundError,ProcessLookupError,PermissionError):
                pass

def qemu_args(work,role="admission", tools=True, serial_names=SERIAL):
    check(role in PROFILES,"ldr_role_invalid")
    cpu,ram,_,_,_=PROFILES[role]
    return ["qemu-system-x86_64","-no-user-config","-nodefaults",
            "-machine","q35,accel=kvm","-cpu","host","-smp",str(cpu),"-m",str(ram),
            "-display","none","-monitor","none","-nic","none","-no-reboot",
            "-sandbox","on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny",
            "-drive",f"file={work/'disk.qcow2'},format=qcow2,if=virtio",
            "-drive",f"file={work/'seed.img'},format=raw,if=virtio,readonly=on",
            *(["-drive",f"file={work/'tools.iso'},format=raw,if=virtio,readonly=on"] if tools else []),
            *(arg for name in serial_names for arg in ("-serial", f"file:{work/name}")),
            "-boot","order=c"]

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
    check(not host.qemu_uid_in_use(uid), "ldr_probe_uid_in_use")
    return uid, grp.getgrnam("kvm").gr_gid


def cloud_config(nonce,expected,role="admission",browser_version=None,fixture=False,docker=False):
    check(docker==(role=="full-ci"),"ldr_docker_role_invalid")
    check(not fixture or role=="ui","ldr_fixture_role_invalid")
    check(role in PROFILES,"ldr_role_invalid")
    if role in ("ui","full-ci"):
        check(isinstance(browser_version,str) and re.fullmatch(r"\d+\.\d+\.\d+\.\d+",browser_version),"ldr_ui_version_invalid")
    check(re.fullmatch(r"[a-f0-9]{32}",nonce) and re.fullmatch(r"[a-f0-9]{40}",expected),"ldr_probe_identity")
    script="""#!/bin/bash
set -euo pipefail
umask 077
exec 3>/dev/ttyS0
trap 'echo LDR_OFFLINE_FAILURE >&3; systemctl poweroff --no-block || true' ERR
test "$(cat /etc/ismd5-ci-isolated-runner)" = ROLE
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
UI_CHECK
FIXTURE_CHECK
DOCKER_CHECK
echo 'LDR_OFFLINE_PASS NONCE' >&3
sync
systemctl poweroff --no-block
"""
    ui_check=""
    if role in ("ui","full-ci"):
        ui_check="""python3 -B /mnt/ldrtools/ci-lab-ui-inputs.py verify --bundle /mnt/ldrtools/ui --manifest /mnt/ldrtools/ui/manifest.json
# Guest only, no download, no automatic downgrade, and no host package changes.
DEBIAN_FRONTEND=noninteractive apt-get -y --no-download --no-install-recommends install /mnt/ldrtools/ui/debs/*.deb
install -d -m 700 -o ldr-runner -g ldr-runner /home/ldr-runner/browser
runuser -u ldr-runner -- env -i HOME=/home/ldr-runner PATH=/usr/bin:/bin python3 -B /mnt/ldrtools/ci-lab-ui-inputs.py extract --bundle /mnt/ldrtools/ui --manifest /mnt/ldrtools/ui/manifest.json --target /home/ldr-runner/browser
chrome=/home/ldr-runner/browser/chrome-headless-shell-linux64/chrome-headless-shell
version=$(runuser -u ldr-runner -- env -i HOME=/home/ldr-runner PATH=/usr/bin:/bin "$chrome" --version)
printf '%s\\n' "$version" >&3
test "$(printf '%s' "$version" | awk '{print $NF}')" = BROWSER_VERSION
# Do not disable Chromium sandbox or expose a debugging port. Failure blocks proof.
runuser -u ldr-runner -- env -i HOME=/home/ldr-runner PATH=/usr/bin:/bin timeout 45 "$chrome" --headless --disable-background-networking --dump-dom 'data:text/html,<html><body><p id="ldr">UI_OFFLINE_OK</p></body></html>' > /tmp/ldr-dom.html
grep -F 'UI_OFFLINE_OK' /tmp/ldr-dom.html >/dev/null
test ! -S /run/docker.sock
echo LDR_BROWSER_SMOKE_PASS >&3
""".replace("BROWSER_VERSION",browser_version)
    fixture_check=""
    if fixture:
        fixture_check="""install -d -m 700 -o ldr-runner -g ldr-runner /home/ldr-runner/fixture-bin /home/ldr-runner/fixture-work
for f in mongod mongosh redis-server redis-cli; do
  install -m 700 -o ldr-runner -g ldr-runner /mnt/ldrtools/fixture/bin/$f /home/ldr-runner/fixture-bin/$f
done
runuser -u ldr-runner -- env -i HOME=/home/ldr-runner PATH=/usr/bin:/bin python3 -B /mnt/ldrtools/ci-lab-native-fixture.py --lock /mnt/ldrtools/fixture/manifest.json --source-sha EXPECTED --binaries /home/ldr-runner/fixture-bin --workspace /home/ldr-runner/fixture-work --apply
echo LDR_NATIVE_FIXTURE_PASS >&3
""".replace("EXPECTED",expected)
    docker_check=""
    if docker:
        docker_check="""install -d -m 700 /root/ldr-docker-debs /root/ldr-docker-work
for f in /mnt/ldrtools/docker/debs/*.deb; do install -m 600 "$f" /root/ldr-docker-debs/; done
python3 -B /mnt/ldrtools/ci-lab-guest-docker.py --lock /mnt/ldrtools/docker/manifest.json --source-sha EXPECTED --bundle /root/ldr-docker-debs --workspace /root/ldr-docker-work --nonce NONCE --apply
echo LDR_GUEST_DOCKER_SMOKE_PASS >&3
""".replace("EXPECTED",expected).replace("NONCE",nonce)
    script=script.replace("NONCE",nonce).replace("EXPECTED",expected).replace("ROLE",role).replace("UI_CHECK",ui_check).replace("FIXTURE_CHECK",fixture_check).replace("DOCKER_CHECK",docker_check)
    script = script.replace("python3 -B /mnt/ldrtools/", f"env UPDATE_GITHUB_REPOSITORY_ID={REPO} python3 -B /mnt/ldrtools/")
    return {"users":[{"name":"ldr-runner","lock_passwd":True,"shell":"/bin/bash","sudo":False}],
            "disable_root":True,"ssh_pwauth":False,"ssh_deletekeys":True,
            "package_update":False,"package_upgrade":False,
            "write_files":[{"path":"/etc/ismd5-ci-isolated-runner","permissions":"0644","content":role+"\n"},
                           {"path":"/usr/local/sbin/ldr-offline-probe","permissions":"0700","content":script}]+([{"path":"/etc/ismd5-ci-ldr-disposable","permissions":"0600","content":nonce+"\n"}] if docker else []),
            "runcmd":[["/usr/local/sbin/ldr-offline-probe"]]}

def probe(args):
    source=private(args.image_dir)
    work=private(args.work)
    check(not any(work.iterdir()),"ldr_workspace_not_empty")
    check(source!=work and source not in work.parents and work not in source.parents,"ldr_workspace_overlap")
    image=signed_image(source,args.release,args.digest)
    role=args.role
    dependency = getattr(args, "dependency_bundle", None)
    receipt_sha = getattr(args, "bundle_receipt_sha256", None)
    check(bool(dependency) == bool(receipt_sha) and (not dependency or role in ("ui", "full-ci")),
          "ldr_probe_bundle_role")
    check(not args.apply or role == "admission" or dependency, "ldr_probe_reviewed_bundle_required")
    reviewed_bundle = None
    if dependency:
        check(not any((args.ui_bundle, args.ui_manifest, args.fixture_bundle, args.fixture_manifest,
                       args.docker_bundle, args.docker_manifest)), "ldr_probe_bundle_mixed")
        root = private(dependency)
        reviewed_bundle = sibling("ci-lab-dependency-bundle").verify(root, receipt_sha, args.source_sha, role, args.digest)
        args.ui_bundle, args.ui_manifest = root / "ui", root / "ui" / "manifest.json"
        if reviewed_bundle["nativeBinaries"]:
            args.fixture_bundle, args.fixture_manifest = root / "fixture", root / "fixture" / "manifest.json"
        if role == "full-ci":
            args.docker_bundle, args.docker_manifest = root / "docker", root / "docker-manifest.json"
    patch_inputs = tuple(getattr(args, k, None) for k in ("patch_review", "patch_review_sha256", "base_status", "security_inrelease"))
    check(not any(patch_inputs) or (all(patch_inputs) and reviewed_bundle is not None), "ldr_probe_patch_inputs")
    check(not args.apply or role == "admission" or all(patch_inputs), "ldr_probe_patch_review_required")
    if all(patch_inputs):
        review, review_sha, status, inrelease = patch_inputs
        sibling("ci-lab-patch-review").review(Path(review), review_sha, Path(status), Path(inrelease),
            args.source_sha, role, args.release, args.digest, receipt_sha, reviewed_bundle)
    ui=None
    if role in ("ui","full-ci"):
        check(args.ui_bundle and args.ui_manifest,"ldr_ui_inputs_required")
        ui_root=private(args.ui_bundle)
        manifest_path=Path(args.ui_manifest).absolute()
        check(manifest_path.parent==ui_root and not manifest_path.is_symlink() and manifest_path.stat().st_size<=1024**2,"ldr_ui_manifest_invalid")
        ui=json.loads(manifest_path.read_text())
        spec=importlib.util.spec_from_file_location("ui",Path(__file__).with_name("ci-lab-ui-inputs.py"))
        ui_tool=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(ui_tool)
        ui_tool.validate_bundle(ui_root,ui)
    fixture=None
    if args.fixture_bundle or args.fixture_manifest:
        check(role=="ui" and args.fixture_bundle and args.fixture_manifest,"ldr_fixture_role_invalid")
        fixture_root=private(args.fixture_bundle)
        fixture_manifest=Path(args.fixture_manifest).absolute()
        check(fixture_manifest.parent==fixture_root and not fixture_manifest.is_symlink() and fixture_manifest.stat().st_size<=1024**2,"ldr_fixture_lock_invalid")
        fixture=json.loads(fixture_manifest.read_text())
        spec=importlib.util.spec_from_file_location("fixture",Path(__file__).with_name("ci-lab-native-fixture.py"))
        fixture_tool=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(fixture_tool)
        fixture_tool.verified_binaries(fixture_root/"bin",fixture,args.source_sha)
    docker=None
    if role=="full-ci" or args.docker_bundle or args.docker_manifest:
        check(role=="full-ci" and args.docker_bundle and args.docker_manifest,"ldr_docker_role_invalid")
        docker_root=private(args.docker_bundle)
        docker_manifest=Path(args.docker_manifest).absolute()
        check(docker_manifest.is_file() and not docker_manifest.is_symlink() and docker_manifest.stat().st_size<=1024**2,"ldr_docker_lock_invalid")
        docker=json.loads(docker_manifest.read_text())
        spec=importlib.util.spec_from_file_location("docker",Path(__file__).with_name("ci-lab-guest-docker.py"))
        docker_tool=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(docker_tool)
        docker_tool.validate(docker_root,docker,args.source_sha)
    archives=private(args.archives)
    lock_path=Path(args.lock)
    check(lock_path.is_file() and not lock_path.is_symlink() and lock_path.stat().st_size<=1024**2,"ldr_tool_lock_invalid")
    lock=json.loads(lock_path.read_text())
    if reviewed_bundle is not None:
        check(json.loads((Path(dependency) / "toolchain.json").read_text()) == lock, "ldr_probe_bundle_toolchain")
    # Reuse the same checked release-pin contract as the materializer.
    spec=importlib.util.spec_from_file_location("toolchain",Path(__file__).with_name("ci-lab-toolchain.py"))
    tool=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    rows=tool.lock_rows(lock,args.source_sha)
    for row in rows:
        check(sha(archives/tool.FILES[row["id"]])==row["sha256"],"ldr_tool_digest_mismatch")
    if ui is not None:
        browser=[r for r in lock["inputs"] if r.get("id")=="browser"]
        version=ui["browserVersion"]
        check(len(browser)==1 and browser[0].get("version")==version and browser[0].get("sha256")==ui["browserSha256"] and browser[0].get("source")==f"https://storage.googleapis.com/chrome-for-testing-public/{version}/linux64/chrome-headless-shell-linux64.zip","ldr_ui_pin_mismatch")
    capacity=True
    capacity_reason=None
    try:host_check(work,role)
    except (ValueError,OSError) as e:
        capacity=False
        capacity_reason=str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_capacity_unverified"
    if not args.apply:
        return {"status":"signed-image-verified-plan-only","role":role,"toolchainInputsVerified":True,"browserInputsVerified":ui is not None,"fixtureInputsVerified":fixture is not None,"dockerInputsVerified":docker is not None,"capacityPass":capacity,"capacityReason":capacity_reason,"readinessAuthorized":False}
    check(capacity,capacity_reason or "ldr_capacity")
    check(work.parent==Path("/tmp"),"ldr_probe_workspace_parent")
    for directory in [archives]+([ui_root] if ui is not None else [])+([fixture_root] if fixture is not None else [])+([docker_root] if docker is not None else []):
        check(directory!=work and directory not in work.parents and work not in directory.parents,"ldr_workspace_overlap")
    nonce=uuid.uuid4().hex
    started=time.monotonic()
    with host.lifecycle_slot() as slot:
        host_check(work,role)
        try:
            # ISO includes only reviewed public tools, pinned lock and recovery script.
            with tempfile.TemporaryDirectory(prefix="iso-",dir=work) as td:
                stage=Path(td)
                for name in TOOLS:
                    shutil.copyfile(archives/name,stage/name)
                for row in rows:
                    check(sha(stage/tool.FILES[row["id"]])==row["sha256"],"ldr_tool_digest_mismatch")
                shutil.copyfile(Path(__file__).with_name("ci-lab-toolchain.py"),stage/"ci-lab-toolchain.py")
                (stage/"lock.json").write_text(json.dumps(lock))
                if ui is not None:
                    target=stage/"ui"
                    target.mkdir()
                    (target/"debs").mkdir()
                    shutil.copyfile(ui_root/"chrome.zip",target/"chrome.zip")
                    for row in ui_tool.rows(ui):
                        shutil.copyfile(ui_root/"debs"/row["file"],target/"debs"/row["file"])
                    (target/"manifest.json").write_text(json.dumps(ui))
                    ui_tool.validate_bundle(target,ui)
                    shutil.copyfile(Path(__file__).with_name("ci-lab-ui-inputs.py"),stage/"ci-lab-ui-inputs.py")
                if fixture is not None:
                    target=stage/"fixture"
                    target.mkdir(mode=0o700)
                    (target/"bin").mkdir(mode=0o700)
                    for name in fixture_tool.NAMES:
                        shutil.copyfile(fixture_root/"bin"/name,target/"bin"/name)
                        (target/"bin"/name).chmod(0o700)
                    fixture_tool.verified_binaries(target/"bin",fixture,args.source_sha)
                    (target/"manifest.json").write_text(json.dumps(fixture))
                    shutil.copyfile(Path(__file__).with_name("ci-lab-native-fixture.py"),stage/"ci-lab-native-fixture.py")
                if docker is not None:
                    target=stage/"docker"
                    target.mkdir(mode=0o700)
                    (target/"debs").mkdir(mode=0o700)
                    for row in docker["packages"]:
                        shutil.copyfile(docker_root/row["file"],target/"debs"/row["file"])
                    docker_tool.validate(target/"debs",docker,args.source_sha)
                    (target/"manifest.json").write_text(json.dumps(docker))
                    shutil.copyfile(Path(__file__).with_name("ci-lab-guest-docker.py"),stage/"ci-lab-guest-docker.py")
                command(["genisoimage","-quiet","-r","-J","-V","LDRTOOLS","-file-mode","0444","-dir-mode","0555","-o",str(work/"tools.iso"),str(stage)],120)
            (work/"user-data").write_text("#cloud-config\n"+json.dumps(cloud_config(nonce,args.source_sha,role,ui["browserVersion"] if ui else None,fixture is not None,docker is not None))+"\n")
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
            command(["qemu-img","create","-f","qcow2","-F","qcow2","-b",str(base),str(work/"disk.qcow2"),str(PROFILES[role][3])+"G"])
        except BaseException:
            host.cleanup_workspace(work, MEDIA, SERIAL)
            raise
        try:
            uid, kvm = isolated_uid()
        except BaseException:
            host.cleanup_workspace(work, MEDIA, SERIAL)
            raise

        def check_launch():
            slot()
            host_check(work, role)

        code = host.run_guest(work, uid, kvm, qemu_args(work, role), PROFILES[role][4], MEDIA, SERIAL, check_launch)
        check(code == 0, "ldr_guest_exit_failed")
        log = host.read_evidence(work, "serial.log").decode("utf8", "replace").splitlines()
        check(log.count("LDR_OFFLINE_PASS " + nonce) == 1, "ldr_guest_proof_missing")
        if role in ("ui", "full-ci"):
            check(log.count("LDR_BROWSER_SMOKE_PASS") == 1, "ldr_ui_proof_missing")
        if fixture is not None:
            check(log.count("LDR_NATIVE_FIXTURE_PASS") == 1, "ldr_fixture_proof_missing")
        if docker is not None:
            check(log.count("LDR_GUEST_DOCKER_SMOKE_PASS") == 1, "ldr_docker_proof_missing")
        return {"status":"offline-full-ci-daemon-smoke-pass" if docker is not None else "offline-"+role+"-guest-pass",
                "dockerDaemonVerified":docker is not None,"containersTested":False,"fixtureVerified":fixture is not None,
                "elapsedSeconds":round(time.monotonic()-started,2),"role":role,"sourceSha":args.source_sha,
                "imageSha256":args.digest,"readinessAuthorized":False}

def main():
    os.umask(0o077)
    p=argparse.ArgumentParser(description=__doc__)
    for key in ("image-dir","release","digest","archives","lock","source-sha","work"):
        p.add_argument("--"+key,required=True)
    p.add_argument("--role",choices=list(PROFILES),default="admission")
    p.add_argument("--ui-bundle")
    p.add_argument("--ui-manifest")
    p.add_argument("--fixture-bundle")
    p.add_argument("--fixture-manifest")
    p.add_argument("--docker-bundle")
    p.add_argument("--docker-manifest")
    p.add_argument("--dependency-bundle")
    p.add_argument("--bundle-receipt-sha256")
    for name in ("patch-review", "patch-review-sha256", "base-status", "security-inrelease"):
        p.add_argument("--" + name)
    p.add_argument("--apply",action="store_true")
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, host.interrupted)
    try:
        print(json.dumps(probe(p.parse_args())))
        return 0
    except (OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"blocked","code":str(e) if re.fullmatch(r"ldr_[a-z_]+",str(e)) else "ldr_guest_probe_failed","readinessAuthorized":False}))
        return 2
if __name__=="__main__":
    raise SystemExit(main())
