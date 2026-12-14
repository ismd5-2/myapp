#!/usr/bin/env python3
"""Read-only LDR preflight and staged fixture manifest verifier. No upload or provisioning."""
import argparse
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import tempfile
import unittest
import urllib.request

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO_ID = int(_repository_id)
SHA = re.compile(r"[0-9a-f]{40}\Z")
HASH = re.compile(r"[0-9a-f]{64}\Z")
SAFE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,239}\Z")
DENY = re.compile(r"(^|[./_-])(env|credentials?|secrets?|tokens?|passwords?|private|id_rsa|id_ed25519|known_hosts|runner|pem|key|p12|pfx)([./_-]|$)", re.I)
MAX_FILE = 64 * 1024 * 1024
MAX_TOTAL = 256 * 1024 * 1024
MAX_ENTRIES = 1000

def require(ok, reason):
    if not ok:
        raise ValueError(reason)

def safe_path(value):
    require(isinstance(value, str) and SAFE.fullmatch(value), "unsafe path")
    p = PurePosixPath(value)
    require(not p.is_absolute() and p.as_posix() == value
            and all(part not in (".", "..") and not part.startswith(".") for part in p.parts)
            and not DENY.search(value), "prohibited path")
    return p

def strict_json(text):
    def pairs(items):
        result = {}
        for k, v in items:
            require(k not in result, "duplicate JSON field")
            result[k] = v
        return result
    return json.loads(text, object_pairs_hook=pairs)

def verify_stage(root, manifest, approved, expected_sha):
    """Verify an already decrypted, owner-controlled staging tree; does not publish it.
    Caller must supply an independently reviewed allowlist and expected exact source SHA.
    Never use on a directory writable by an untrusted concurrent process.
    """
    root = Path(root)
    require(root.is_dir() and not root.is_symlink() and root.resolve() == root.absolute(),
            "unsafe staging root")
    require(isinstance(expected_sha, str) and SHA.fullmatch(expected_sha), "invalid expected SHA")
    require(isinstance(manifest, dict) and set(manifest) == {
        "schema", "repository_id", "source_sha", "backup_id", "created_utc", "files"
    }, "invalid manifest shape")
    require(type(manifest["schema"]) is int and manifest["schema"] == 1
            and type(manifest["repository_id"]) is int and manifest["repository_id"] == REPO_ID
            and manifest["source_sha"] == expected_sha, "wrong schema, repo or source SHA")
    require(isinstance(manifest["backup_id"], str)
            and re.fullmatch(r"[a-zA-Z0-9-]{1,80}", manifest["backup_id"]), "invalid backup ID")
    created = manifest["created_utc"]
    require(isinstance(created, str) and created.endswith("Z"), "invalid creation timestamp")
    dt.datetime.fromisoformat(created[:-1] + "+00:00")
    require(isinstance(approved, dict) and 0 < len(approved) <= MAX_ENTRIES, "empty or invalid allowlist")
    for name, role in approved.items():
        safe_path(name)
        require(role in ("synthetic-fixture", "redacted-config", "approved-evidence"), "invalid role")
    files = manifest["files"]
    require(isinstance(files, list) and len(files) == len(approved), "wrong file count")
    entries = {}
    total = 0
    for entry in files:
        require(isinstance(entry, dict) and set(entry) == {"path", "size", "sha256", "role"},
                "invalid file entry")
        name = str(safe_path(entry["path"]))
        require(name not in entries and name in approved and entry["role"] == approved[name],
                "duplicate or unapproved entry")
        size = entry["size"]
        require(type(size) is int and 0 <= size <= MAX_FILE, "invalid file size")
        require(isinstance(entry["sha256"], str) and HASH.fullmatch(entry["sha256"]), "invalid hash")
        total += size
        require(total <= MAX_TOTAL, "stage exceeds limit")
        entries[name] = entry
    require(set(entries) == set(approved), "allowlist mismatch")
    actual = set()
    directories = {str(parent) for name in approved for parent in PurePosixPath(name).parents
                   if str(parent) != "."}
    for base, dirs, names in os.walk(root, followlinks=False):
        for name in dirs:
            p = Path(base) / name
            require(not p.is_symlink() and p.relative_to(root).as_posix() in directories,
                    "unexpected directory or symlink")
        for name in names:
            p = Path(base) / name
            relative = p.relative_to(root).as_posix()
            require(relative in entries, "unexpected file")
            st = p.lstat()
            require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1, "not an independent regular file")
            entry = entries[relative]
            require(st.st_size == entry["size"], "file size mismatch")
            with os.fdopen(os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
                opened = os.fstat(stream.fileno())
                require((opened.st_dev, opened.st_ino, opened.st_size) == (st.st_dev, st.st_ino, st.st_size),
                        "file changed")
                digest = hashlib.sha256()
                remaining = entry["size"]
                while remaining:
                    chunk = stream.read(min(remaining, 1024 * 1024))
                    require(bool(chunk), "truncated file")
                    digest.update(chunk)
                    remaining -= len(chunk)
                require(not stream.read(1) and digest.hexdigest() == entry["sha256"], "hash mismatch")
            actual.add(relative)
    require(actual == set(entries), "missing file")
    return {"status": "verified-staging-only", "files": len(actual), "bytes": total}

def preflight(disk_path, min_ram_mib, min_disk_gib, network):
    checks = {}
    release = {}
    for line in Path("/etc/os-release").read_text().splitlines():
        k, sep, v = line.partition("=")
        if sep:
            release[k] = v.strip('"')
    checks["ubuntu_24_04"] = release.get("ID") == "ubuntu" and release.get("VERSION_ID") == "24.04"
    checks["x86_64"] = os.uname().machine == "x86_64"
    with open("/proc/meminfo") as stream:
        mem = {line.split(":")[0]: int(line.split()[1]) // 1024 for line in stream if line.startswith(("MemTotal:", "MemAvailable:"))}
    disk = shutil.disk_usage(disk_path).free // (1024 ** 3)
    checks["ram_capacity"] = mem["MemTotal"] >= min_ram_mib
    checks["disk_capacity"] = disk >= min_disk_gib
    try:
        with open("/dev/kvm", "r+b", buffering=0) as kvm:
            checks["kvm_api"] = fcntl.ioctl(kvm, 0xAE00, 0) == 12
    except OSError:
        checks["kvm_api"] = False
    for cmd in ("git", "python3", "qemu-system-x86_64", "docker", "age"):
        checks["tool_" + cmd] = shutil.which(cmd) is not None
    try:
        p = subprocess.run(["timedatectl", "show", "-p", "NTPSynchronized", "--value"],
                           capture_output=True, text=True, timeout=5, check=False)
        checks["time_synchronized"] = p.returncode == 0 and p.stdout.strip() == "yes"
    except (OSError, subprocess.TimeoutExpired):
        checks["time_synchronized"] = False
    for host in ("https://github.com", "https://api.github.com", "https://cloud-images.ubuntu.com"):
        key = "tls_" + host.split("//")[1]
        if not network:
            checks[key] = None
            continue
        try:
            with urllib.request.urlopen(urllib.request.Request(host, method="HEAD"), timeout=8) as response:
                checks[key] = 200 <= response.status < 400
        except (OSError, ValueError):
            checks[key] = False
    return {"status": "preflight-pass-not-readiness" if all(v is True for v in checks.values()) else "blocked-or-incomplete",
            "checks": checks, "ram_mib": mem, "free_disk_gib": disk}

class ContractTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.payload = b"synthetic only"
        (self.root / "fixture.json").write_bytes(self.payload)
        self.sha = "a" * 40
        self.approved = {"fixture.json": "synthetic-fixture"}
        self.manifest = {"schema": 1, "repository_id": REPO_ID, "source_sha": self.sha,
                         "backup_id": "synthetic-test", "created_utc": "2026-11-27T00:00:00Z",
                         "files": [{"path": "fixture.json", "role": "synthetic-fixture",
                                    "size": len(self.payload), "sha256": hashlib.sha256(self.payload).hexdigest()}]}
    def verify(self):
        return verify_stage(self.root, self.manifest, self.approved, self.sha)
    def test_valid(self):
        self.assertEqual(self.verify()["files"], 1)
    def test_wrong_repo(self):
        self.manifest["repository_id"] = 1
        with self.assertRaises(ValueError): self.verify()
    def test_wrong_sha(self):
        self.manifest["source_sha"] = "b" * 40
        with self.assertRaises(ValueError): self.verify()
    def test_tamper(self):
        (self.root / "fixture.json").write_bytes(b"x" * len(self.payload))
        with self.assertRaises(ValueError): self.verify()
    def test_traversal(self):
        self.manifest["files"][0]["path"] = "a/../fixture.json"
        with self.assertRaises(ValueError): self.verify()
    def test_symlink(self):
        p = self.root / "fixture.json"
        p.unlink()
        p.symlink_to("/dev/null")
        with self.assertRaises(ValueError): self.verify()
    def test_hardlink(self):
        os.link(self.root / "fixture.json", self.root / "copy")
        with self.assertRaises(ValueError): self.verify()
    def test_extra(self):
        (self.root / ".env").touch()
        with self.assertRaises(ValueError): self.verify()
    def test_missing(self):
        (self.root / "fixture.json").unlink()
        with self.assertRaises(ValueError): self.verify()
    def test_duplicate_json(self):
        with self.assertRaises(ValueError): strict_json('{"a":1,"a":2}')
    def test_secret_name(self):
        with self.assertRaises(ValueError): safe_path("config/private-key.txt")
    def test_empty_allowlist(self):
        self.approved = {}
        with self.assertRaises(ValueError): self.verify()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("preflight")
    p.add_argument("--disk-path", default="/")
    p.add_argument("--min-ram-mib", type=int, default=7500)
    p.add_argument("--min-disk-gib", type=int, default=40)
    p.add_argument("--network", action="store_true")
    v = sub.add_parser("verify-stage")
    v.add_argument("--root", required=True)
    v.add_argument("--manifest", required=True)
    v.add_argument("--allowlist", required=True)
    v.add_argument("--expected-sha", required=True)
    sub.add_parser("selftest")
    args = parser.parse_args()
    if args.command == "selftest":
        return 0 if unittest.TextTestRunner(verbosity=2).run(
            unittest.defaultTestLoader.loadTestsFromTestCase(ContractTests)).wasSuccessful() else 1
    try:
        if args.command == "preflight":
            require(args.min_ram_mib > 0 and args.min_disk_gib > 0, "invalid capacity threshold")
            result = preflight(args.disk_path, args.min_ram_mib, args.min_disk_gib, args.network)
        else:
            result = verify_stage(args.root, strict_json(Path(args.manifest).read_text()),
                                  strict_json(Path(args.allowlist).read_text()), args.expected_sha)
        print(json.dumps(result, indent=2))
        return 0 if result["status"] != "blocked-or-incomplete" else 2
    except (ValueError, OSError, TypeError, KeyError):
        print(json.dumps({"status": "blocked", "error": "invalid input or unavailable resource"}))
        return 2

if __name__ == "__main__":
    raise SystemExit(main())
