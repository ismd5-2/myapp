#!/usr/bin/env python3
"""One-job Admission VM manager. No production credentials or readiness writes."""
import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.request

# Use names and IDs from a single source, even with partial configuration.
_PREFIX = "" if any(key in os.environ for key in (
    "GITHUB_REPOSITORY", "GITHUB_REPOSITORY_ID", "GITHUB_REPOSITORY_OWNER_ID"
)) else "UPDATE_"
REPO = os.environ.get(_PREFIX + "GITHUB_REPOSITORY", "")
repository_id = os.environ.get(_PREFIX + "GITHUB_REPOSITORY_ID", "")
owner_id = os.environ.get(_PREFIX + "GITHUB_REPOSITORY_OWNER_ID", "")
REPO_ID = int(repository_id) if re.fullmatch("[1-9][0-9]{0,15}", repository_id) else None
OWNER_ID = int(owner_id) if re.fullmatch("[1-9][0-9]{0,15}", owner_id) else None
LABEL = "ismd5-admission-isolated"
ROOT = Path("/var/lib/ismd5-ci-admission")
UNIT = "ismd5-ci-admission"
PREFIX = "qit-admission-"
PROXY = "http://10.0.2.100:3128"


class LifecycleError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise LifecycleError(message)


def command(*args, data=None, timeout=60, check=True):
    result = subprocess.run(args, input=data, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=timeout)
    if check and result.returncode:
        # Never echo subprocess arguments, input or remote stderr (may contain secrets).
        raise LifecycleError(f"{Path(args[0]).name} failed ({result.returncode})")
    return result


def unit_active(unit):
    result = command("systemctl", "show", unit, "-p", "LoadState", "-p", "ActiveState",
                     "-p", "MainPID", "-p", "ControlPID", timeout=10)
    rows = [line.split("=", 1) for line in result.stdout.splitlines()]
    require(len(rows) == 4 and all(len(row) == 2 for row in rows), "unknown systemd unit state")
    props = dict(rows)
    require(set(props) == {"LoadState", "ActiveState", "MainPID", "ControlPID"}, "unknown systemd unit state")
    if (props["LoadState"] == "loaded" and props["ActiveState"] == "active"
            and re.fullmatch(r"[1-9][0-9]*", props["MainPID"]) and props["ControlPID"] == "0"):
        return True
    if (props["MainPID"] == props["ControlPID"] == "0"
            and (props["LoadState"], props["ActiveState"]) in {
                ("not-found", "inactive"), ("loaded", "inactive"), ("loaded", "failed")}):
        return False
    raise LifecycleError("systemd unit transitioning or state unavailable")


def exact_catalog(payload, key):
    require(isinstance(payload, dict) and isinstance(payload.get(key), list), "malformed API catalog")
    rows = payload[key]
    require(type(payload.get("total_count")) is int and payload["total_count"] == len(rows) <= 100
            and all(isinstance(r, dict) and type(r.get("id")) is int and r["id"] > 0 for r in rows)
            and len({r["id"] for r in rows}) == len(rows), "incomplete or malformed API catalog")
    return rows


def read_token(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "r", encoding="ascii") as stream:
        st = os.fstat(stream.fileno())
        require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and
                not (st.st_mode & 0o077) and st.st_size <= 1024,
                "credential must be a root-owned private regular file")
        token = stream.read().strip()
    require(bool(re.fullmatch(r"[A-Za-z0-9_]{20,512}", token)), "invalid credential format")
    return token


class GitHub:
    def __init__(self, token):
        self.token = token

    def api(self, path="", method="GET", payload=None, missing_ok=False):
        require(REPO_ID and re.fullmatch("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}", REPO),
                "repository scope required")
        url = "https://api.github.com/repos/" + REPO + path
        request = urllib.request.Request(url, method=method,
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={"Authorization": "Bearer " + self.token,
                     "Accept": "application/vnd.github+json",
                     "Content-Type": "application/json",
                     "X-GitHub-Api-Version": "2022-11-28"})
        # Refuse redirects: the administration credential is host-only and API-only.
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        try:
            with opener.open(request, timeout=20) as response:
                raw = response.read(2 * 1024 * 1024 + 1)
                require(len(raw) <= 2 * 1024 * 1024, "GitHub response too large")
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            if missing_ok and exc.code == 404:
                return None
            raise LifecycleError(f"GitHub API {method} returned HTTP {exc.code}") from None

    def identity(self):
        r = self.api()
        require(REPO_ID and r.get("id") == REPO_ID and type(r.get("private")) is bool and r.get("full_name") == REPO
                and (r["private"] or r.get("visibility") == "public") and not r.get("fork") and not r.get("archived")
                and r.get("default_branch") == "main" and (r.get("owner") or {}).get("id") and (not OWNER_ID or r["owner"]["id"] == OWNER_ID),
                "verified repository required")

    def runners(self):
        rows = []
        total = None
        for page in range(1, 11):
            r = self.api(f"/actions/runners?per_page=100&page={page}")
            if total is None:
                total = r["total_count"]
            require(type(total) is int and 0 <= total <= 1000 and type(r["total_count"]) is int
                    and r["total_count"] == total and isinstance(r["runners"], list)
                    and len(r["runners"]) == min(100, total - len(rows)), "runner inventory inconsistent")
            rows.extend(r["runners"])
            if len(rows) == total:
                require(all(type(x["id"]) is int and x["id"] > 0 and isinstance(x["name"], str)
                            and x["status"] in ("online", "offline") and type(x["busy"]) is bool
                            and isinstance(x["labels"], list)
                            and all(isinstance(label.get("name"), str) for label in x["labels"]) for x in rows)
                        and len({x["id"] for x in rows}) == len(rows),
                        "runner inventory inconsistent")
                return rows
        raise LifecycleError("runner inventory too large")

    def find(self, name):
        require(re.fullmatch(PREFIX + r"[a-f0-9]{16}", name), "invalid managed runner name")
        rows = [x for x in self.runners() if x["name"] == name]
        require(len(rows) <= 1, "duplicate managed runner name")
        return rows[0] if rows else None

    def registration_token(self):
        r = self.api("/actions/runners/registration-token", "POST", {})
        token = r["token"]
        require(bool(re.fullmatch(r"[A-Za-z0-9_]{20,512}", token)), "invalid registration response")
        return token

    def remove_owned(self, name, expected_id=None):
        r = self.find(name)
        if r is None:
            return False
        require(expected_id is None or r["id"] == expected_id, "runner identity changed")
        require(isinstance(r["id"], int) and r["id"] > 0 and
                LABEL in {x["name"] for x in r["labels"]}, "runner label/ID mismatch")
        require(not r["busy"], "runner busy; refuse remote deletion")
        self.api(f"/actions/runners/{r['id']}", "DELETE", missing_ok=True)
        require(self.find(name) is None, "remote runner still present; retain lifecycle journal")
        return True


class State:
    def __init__(self, directory):
        self.dir = directory
        self.path = directory / "state.json"

    def save(self, value):
        tmp = self.dir / "state.tmp"
        with tmp.open("w") as f:
            json.dump(value, f)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, self.path)

    def load(self):
        return json.loads(self.path.read_text()) if self.path.exists() else None

    def clear(self):
        self.path.unlink(missing_ok=True)


class VM:
    def __init__(self, root=ROOT):
        self.root = root
        self.vm = root / "vm"
        self.admin = root / "admin"
        self.life = root / "lifecycle"
        self.disk = self.vm / "disk.qcow2"
        self.seed = self.vm / "lifecycle-seed.img"
        self.serial = self.vm / "lifecycle-serial.log"
        self.key = self.life / "guest_key"
        self.known = self.life / "known_hosts"
        self.memory_mb = 2048
        self.memory_limit_mb = 2800
        self.extra_iso = None

    def active(self):
        return unit_active(UNIT)

    def temporary_assets(self):
        return [self.disk, self.seed, self.key, self.key.with_suffix(".pub"), self.known,
                self.life / "user-data", self.life / "meta-data"]

    def assert_owned(self):
        r = command("systemctl", "show", UNIT, "-p", "User", "-p", "ExecStart").stdout
        require("User=qit-ci-admission\n" in r and str(self.disk) in r,
                "refuse to touch non-managed systemd unit")

    def preflight(self):
        require(not self.active(), "VM already active; recover first")
        require(not any(p.exists() or p.is_symlink() for p in self.temporary_assets()),
                "stale lifecycle assets; recover first")
        require(Path("/dev/kvm").exists(), "KVM unavailable")
        info = Path("/proc/meminfo").read_text()
        available = int(re.search(r"^MemAvailable:\s+(\d+)", info, re.M).group(1))
        require(available >= 4 * 1024 * 1024, "at least 4 GiB available RAM required")
        require(shutil.disk_usage(self.vm).free >= 20 * 1024**3, "at least 20 GiB free disk required")
        require(not command("ss", "-H", "-ltn", "( sport = :43182 )").stdout.strip(), "SSH port occupied")
        for f in [self.vm / "base.qcow2", self.vm / "tools.iso", self.root / "connect-proxy.py",
                  self.admin / "install-guest.sh", self.admin / "user-data", self.admin / "network-config"]:
            require(f.is_file() and not f.is_symlink(), "missing trusted provisioning input")

    def boot(self, name):
        # New identity and SSH key for every writable guest, never reuse a prior seed.
        command("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(self.key))
        data = (self.admin / "user-data").read_text()
        pattern = r"(?m)^      - ssh-ed25519 .+$"
        data, n = re.subn(pattern, "      - " + self.key.with_suffix(".pub").read_text().strip(), data)
        require(n == 1, "unexpected cloud-init template")
        (self.life / "user-data").write_text(data)
        (self.life / "meta-data").write_text(f"instance-id: {name}\nlocal-hostname: ismd5-ci-admission\n")
        command("cloud-localds", "-N", str(self.admin / "network-config"), str(self.seed),
                str(self.life / "user-data"), str(self.life / "meta-data"))
        command("qemu-img", "create", "-q", "-f", "qcow2", "-F", "qcow2", "-b",
                str(self.vm / "base.qcow2"), str(self.disk), "16G")
        command("chown", "qit-ci-admission:qit-ci-admission", str(self.seed), str(self.disk))
        self.seed.chmod(0o400)
        ips = command("ip", "-j", "address", "show").stdout
        addresses = [a["local"] for dev in json.loads(ips) for a in dev.get("addr_info", [])
                     if a["family"] == "inet"]
        (self.root / "host-ips").write_text("\n".join(addresses) + "\n")
        (self.root / "host-ips").chmod(0o644)
        props = ["User=qit-ci-admission", "Group=qit-ci-admission", "SupplementaryGroups=kvm",
                 "NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes",
                 "ProtectKernelTunables=yes", "ProtectKernelModules=yes", "RestrictSUIDSGID=yes",
                 "CapabilityBoundingSet=", f"ReadWritePaths={self.vm}", "UMask=0077",
                 f"MemoryMax={self.memory_limit_mb}M", "CPUQuota=200%", "TasksMax=128", "Restart=no", "RuntimeMaxSec=3600"]
        command("systemd-run", "--unit=" + UNIT, *["--property=" + p for p in props],
                "/usr/bin/qemu-system-x86_64", "-enable-kvm", "-cpu", "host", "-smp", "2", "-m", str(self.memory_mb),
                "-drive", f"file={self.disk},if=virtio,format=qcow2",
                "-drive", f"file={self.seed},if=virtio,format=raw,readonly=on",
                "-drive", f"file={self.vm / 'tools.iso'},media=cdrom,readonly=on",
                *(["-drive", f"file={self.extra_iso},media=cdrom,readonly=on"] if self.extra_iso else []),
                "-netdev", "user,id=qitnet,restrict=on,ipv6=off,hostfwd=tcp:127.0.0.1:43182-:22,"
                f"guestfwd=tcp:10.0.2.100:3128-cmd:/usr/bin/python3 {self.root / 'connect-proxy.py'}",
                "-device", "virtio-net-pci,netdev=qitnet", "-display", "none", "-monitor", "none",
                "-serial", f"file:{self.serial}", "-no-reboot")
        deadline = time.monotonic() + 150
        while time.monotonic() < deadline:
            require(self.active(), "guest stopped before boot")
            r = command("ssh-keyscan", "-T", "3", "-t", "ed25519", "-p", "43182", "127.0.0.1",
                        timeout=8, check=False)
            if r.returncode == 0 and r.stdout.strip():
                fp = command("ssh-keygen", "-lf", "-", data=r.stdout).stdout.split()[1]
                if self.serial.exists() and fp in self.serial.read_text(errors="replace"):
                    self.known.write_text(r.stdout)
                    self.ssh("sudo true")
                    self.ssh("sudo cloud-init status --wait", timeout=150)
                    print("VM_BOOT_PASS", flush=True)
                    return
            time.sleep(3)
        raise LifecycleError("guest SSH identity not verified before deadline")

    def ssh(self, remote, data=None, timeout=60, check=True):
        return command("ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
                       "-o", "StrictHostKeyChecking=yes", "-o", f"UserKnownHostsFile={self.known}",
                       "-i", str(self.key), "-p", "43182", "qitadmin@127.0.0.1", remote,
                       data=data, timeout=timeout, check=check)

    def install(self):
        installer = (self.admin / "install-guest.sh").read_text().replace(
            "! findmnt -t 9p,virtiofs",
            'mount_types=$(findmnt -rn -o FSTYPE); if grep -Eq "^(9p|virtiofs)$" <<< "$mount_types"; then exit 1; fi')
        installer = installer.replace("set -Eeuo pipefail", "set -Eeuo pipefail\ntrap 'echo INSTALL_FAILED_LINE=$LINENO >&2' ERR", 1)
        r = self.ssh("sudo bash -s", installer, timeout=180, check=False)
        if r.returncode:
            line = re.search(r"INSTALL_FAILED_LINE=([0-9]+)", r.stderr)
            raise LifecycleError("guest installer failed" + (f" at line {line[1]}" if line else ""))
        require("GUEST_TOOLS_PASS" in r.stdout, "guest tool validation failed")
        print("VM_TOOLS_PASS", flush=True)
        script = """set -Eeuo pipefail
export https_proxy=http://10.0.2.100:3128 HTTPS_PROXY=http://10.0.2.100:3128
export http_proxy=$https_proxy HTTP_PROXY=$HTTPS_PROXY
curl -fsS --max-time 15 https://api.github.com/repos/actions/checkout | python3 -c 'import json,sys;assert json.load(sys.stdin)["full_name"]=="actions/checkout"'
git ls-remote https://github.com/actions/checkout.git HEAD >/dev/null
for host in quangit.pro 169.254.169.254 10.0.2.2 127.0.0.1 example.com; do
  status=$(curl -sS -o /dev/null -w '%{http_connect}' --max-time 5 --noproxy '' --proxy "$https_proxy" "https://$host/" 2>/dev/null || true)
  test "$status" = 403
done
if curl -fsS --noproxy '*' --connect-timeout 3 --max-time 5 --resolve api.github.com:443:140.82.112.5 https://api.github.com/ >/dev/null 2>&1; then exit 1; fi
echo NETWORK_PASS
"""
        require("NETWORK_PASS" in self.ssh("sudo -u qitrunner bash -s", script).stdout, "network preflight failed")

    def register(self, name, token):
        require(re.fullmatch(PREFIX + r"[a-f0-9]{16}", name), "invalid name")
        # Only the short-lived registration token crosses SSH stdin; the PAT stays on host.
        script = """set -Eeuo pipefail
read -r token
cd /home/qitrunner/actions-runner
test ! -e .runner && test ! -e .credentials
export https_proxy=http://10.0.2.100:3128 http_proxy=http://10.0.2.100:3128
export HTTPS_PROXY=$https_proxy HTTP_PROXY=$http_proxy
runuser -u qitrunner -- env HOME=/home/qitrunner PATH=/usr/local/bin:/usr/bin:/bin ./config.sh --url REPOSITORY_URL --token "$token" --name NAME --labels RUNNER_LABEL --ephemeral --unattended
unset token
systemd-run --unit=qit-admission-once --uid=qitrunner --gid=qitrunner --working-directory=/home/qitrunner/actions-runner --property=Restart=no --property=RuntimeMaxSec=1800 --setenv=HOME=/home/qitrunner --setenv=PATH=/usr/local/bin:/usr/bin:/bin --setenv=https_proxy=$https_proxy --setenv=http_proxy=$http_proxy --setenv=HTTPS_PROXY=$HTTPS_PROXY --setenv=HTTP_PROXY=$HTTP_PROXY /home/qitrunner/actions-runner/run.sh
"""
        # Install script through stdin separately; no secret embedded in script or command.
        self.ssh("sudo tee /run/qit-register.sh >/dev/null && sudo chmod 700 /run/qit-register.sh",
                 script.replace("NAME", name).replace("RUNNER_LABEL", LABEL)
                 .replace("REPOSITORY_URL", "https://github.com/" + REPO))
        self.ssh("sudo bash /run/qit-register.sh", token + "\n", timeout=120)

    def local_finished(self):
        if not self.active():
            return False
        r = self.ssh("sudo test ! -e /home/qitrunner/actions-runner/.runner && "
                     "sudo test ! -e /home/qitrunner/actions-runner/.credentials && "
                     "sudo test ! -e /home/qitrunner/actions-runner/.credentials_rsaparams && "
                     "! pgrep -x Runner.Listener && ! pgrep -x Runner.Worker", check=False)
        return r.returncode == 0

    def cleanup(self):
        if self.active():
            self.assert_owned()
            command("systemctl", "stop", UNIT, timeout=45)
        require(not self.active(), "guest still active; preserve disk")
        if self.disk.exists():
            require(not self.disk.is_symlink(), "unexpected overlay symlink")
            r = json.loads(command("qemu-img", "info", "--output=json", str(self.disk)).stdout)
            require(r.get("backing-filename") == str(self.vm / "base.qcow2"), "unexpected overlay backing")
            self.disk.unlink()
        for p in self.temporary_assets()[1:]:
            p.unlink(missing_ok=True)
        # Console contains no registration token; retain as evidence until next boot.
        print("VM_CLEANUP_PASS", flush=True)


def execute(vm, state, api=None, wait=900, tick=5, queue_key=None):
    require(queue_key is None or re.fullmatch(r"[1-9][0-9]{0,15}:[1-9][0-9]{0,15}", queue_key), "invalid queue key")
    vm.preflight()
    name = PREFIX + secrets.token_hex(8)
    record = {"name": name, "phase": "provisioning", "id": None}
    if queue_key is not None:
        record["queue_key"] = queue_key
    state.save(record)
    try:
        vm.boot(name)
        vm.install()
        record["phase"] = "prepared"
        state.save(record)
        print("VM_PREFLIGHT_PASS", flush=True)
        if api is None:
            return "probe_pass"
        api.identity()
        require(api.find(name) is None, "runner name collision")
        record["phase"] = "registration_pending"
        state.save(record)
        vm.register(name, api.registration_token())
        deadline = time.monotonic() + wait
        seen = False
        while time.monotonic() < deadline:
            r = api.find(name)
            if r:
                require(LABEL in {x["name"] for x in r["labels"]}, "wrong runner label")
                require(record["id"] in (None, r["id"]), "runner identity changed")
                if not seen:
                    record.update(id=r["id"], phase="registered")
                    state.save(record)
                    print(f"REGISTERED {name} id={r['id']}", flush=True)
                seen = True
            elif seen and vm.local_finished():
                print("EPHEMERAL_REMOTE_AND_LOCAL_CLEANUP_PASS", flush=True)
                return "one_job_consumed"
            time.sleep(tick)
        raise LifecycleError("runner registration/job deadline exceeded")
    finally:
        # Stop the VM before remote cleanup. On uncertainty preserve the journal for recovery.
        vm.cleanup()
        if api and record["phase"] in ("registration_pending", "registered"):
            api.identity()
            api.remove_owned(name, record["id"])
        state.clear()


def recover(vm, state, api=None):
    r = state.load()
    require(r is not None and re.fullmatch(PREFIX + r"[a-f0-9]{16}", r["name"]), "no valid managed journal")
    vm.cleanup()
    if r["phase"] in ("registration_pending", "registered"):
        require(api is not None, "credential required for remote cleanup; journal retained")
        api.identity()
        api.remove_owned(r["name"], r["id"])
    state.clear()


@contextmanager
def lifecycle_lock(vm):
    vm.life.mkdir(mode=0o700, exist_ok=True)
    require(vm.life.is_dir() and not vm.life.is_symlink() and vm.life.stat().st_uid == 0
            and not vm.life.stat().st_mode & 0o077, "unsafe lifecycle directory")
    with (vm.life / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("mode", choices=["probe", "run", "recover", "status"])
    p.add_argument("--credential-file", type=Path)
    p.add_argument("--wait-seconds", type=int, default=1800)
    p.add_argument("--queue-key")
    p.add_argument("--queue-role", choices=["admission", "ui"])
    a = p.parse_args()
    require(os.geteuid() == 0, "root required")
    require(10 <= a.wait_seconds <= 1800, "wait must be 10..1800 seconds")
    require(a.queue_key is None or a.mode == "run", "queue key only for managed run")
    require((a.queue_key is None) == (a.queue_role is None), "queue key and role must be supplied together")
    require(a.queue_key is None or LABEL == "ismd5-" + a.queue_role + "-isolated", "queue role does not match lifecycle")
    os.umask(0o077)
    vm = VM()
    with lifecycle_lock(vm):
        state = State(vm.life)
        if a.mode == "status":
            print(json.dumps({"active": vm.active(), "overlay": vm.disk.exists(), "state": state.load()}))
            return
        api = GitHub(read_token(a.credential_file)) if a.credential_file else None
        if a.mode == "run":
            require(api is not None, "dedicated runner administration credential required")
            api.identity()
        if a.mode == "recover":
            recover(vm, state, api)
        else:
            require(state.load() is None, "pending lifecycle journal; recover first")
            print(execute(vm, state, api if a.mode == "run" else None, a.wait_seconds, queue_key=a.queue_key), flush=True)


if __name__ == "__main__":
    def interrupted(signum, frame):
        raise LifecycleError("interrupted; cleanup requested")
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        main()
    except Exception as exc:
        # Generic failure category only for unexpected exceptions; no secrets or API payloads.
        print("FAILED: " + (str(exc) if isinstance(exc, LifecycleError) else type(exc).__name__), file=sys.stderr)
        sys.exit(1)
