#!/usr/bin/env python3
"""Bounded, local lab-only encrypted archive. No upload, registration or live restore."""
import argparse
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import resource
import shutil
import stat
import subprocess
import tempfile
import unittest
import zipfile

# Also used as a standalone tool in an offline guest.
_repository_id = os.environ.get("GITHUB_REPOSITORY_ID") or os.environ.get("UPDATE_GITHUB_REPOSITORY_ID", "")
if not (_repository_id.isascii() and _repository_id.isdecimal() and 0 < len(_repository_id) <= 16 and not _repository_id.startswith("0")):
    raise ValueError("ldr_repository_context_required")
REPO_ID = int(_repository_id)
MAX_FILE = 16 * 1024**2
MAX_TOTAL = 64 * 1024**2
MAX_ARCHIVE = MAX_TOTAL + 2 * 1024**2
ROLES = {"synthetic-fixture", "redacted-config", "approved-evidence"}
MANIFEST = "manifest.json"
DENY = re.compile(r"(^|[./_-])(env|credentials?|secrets?|tokens?|passwords?|private|id_rsa|id_ed25519|known_hosts|runner|pem|key|p12|pfx)([./_-]|$)", re.I)
SENSITIVE = re.compile(rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|AKIA|ASIA|sk_live_|xox[baprs]-)[A-Za-z0-9_-]{12,}|(?:password|api[_-]?key|access[_-]?token|client[_-]?secret)\s*['\"]?\s*[:=]\s*['\"]?[^\s,'\"{}]{8,}", re.I)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def safe_path(name):
    require(isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,239}", name), "unsafe path")
    p = PurePosixPath(name)
    require(p.as_posix() == name and not p.is_absolute() and
            all(not x.startswith(".") for x in p.parts) and not DENY.search(name)
            and name != MANIFEST, "prohibited path")
    return name


def allowlist(value):
    require(isinstance(value, dict) and 0 < len(value) <= 500, "invalid allowlist")
    for name, role in value.items():
        safe_path(name)
        require(role in ROLES, "invalid role")
    return value


def strict_json(raw):
    def pairs(items):
        result = {}
        for k, v in items:
            require(k not in result, "duplicate JSON field")
            result[k] = v
        return result
    return json.loads(raw, object_pairs_hook=pairs)


def private_dir(path):
    p = Path(path).absolute()
    s = p.lstat()
    require(p.resolve() == p and stat.S_ISDIR(s.st_mode) and s.st_uid == os.geteuid()
            and not s.st_mode & 0o077, "owner-only directory required")
    return p


def read_file(path, maximum):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        s = os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_size <= maximum, "unsafe file")
        data = f.read(maximum + 1)
        end = os.fstat(f.fileno())
        require(len(data) == s.st_size and end.st_mtime_ns == s.st_mtime_ns and end.st_size == s.st_size,
                "file changed")
        return data


def scan(data):
    data.decode("utf-8")
    require(b"\x00" not in data and not SENSITIVE.search(data), "potential secret or binary input")
    return data


def sha(data):
    return hashlib.sha256(data).hexdigest()


def identity(source_sha, backup_id):
    require(isinstance(source_sha, str) and re.fullmatch(r"[0-9a-f]{40}", source_sha), "invalid source SHA")
    require(isinstance(backup_id, str) and re.fullmatch(r"[A-Za-z0-9-]{1,80}", backup_id), "invalid backup ID")


def encode(stage, approved, source_sha, backup_id):
    stage = private_dir(stage)
    approved = allowlist(approved)
    identity(source_sha, backup_id)
    dirs = {str(p) for n in approved for p in PurePosixPath(n).parents if str(p) != "."}
    found = set()
    for root, subdirs, files in os.walk(stage, followlinks=False):
        for name in subdirs:
            p = Path(root) / name
            require(not p.is_symlink() and p.relative_to(stage).as_posix() in dirs, "unexpected directory")
        for name in files:
            found.add((Path(root) / name).relative_to(stage).as_posix())
    require(found == set(approved), "unexpected or missing file")
    entries, data, total = [], {}, 0
    for name, role in sorted(approved.items()):
        p = stage / name
        require(p.resolve() == p, "symlink input")
        value = scan(read_file(p, MAX_FILE))
        total += len(value)
        require(total <= MAX_TOTAL, "archive too large")
        data[name] = value
        entries.append({"path": name, "role": role, "size": len(value), "sha256": sha(value)})
    m = {"schema": 1, "repository_id": REPO_ID, "source_sha": source_sha, "backup_id": backup_id,
         "created_utc": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"), "files": entries}
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED) as z:
        z.writestr(MANIFEST, json.dumps(m, sort_keys=True))
        for name, value in data.items():
            z.writestr(name, value)
    require(out.tell() <= MAX_ARCHIVE, "archive too large")
    return out.getvalue()


def decode(raw, approved, source_sha, backup_id):
    approved = allowlist(approved)
    identity(source_sha, backup_id)
    require(len(raw) <= MAX_ARCHIVE, "archive too large")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        infos = z.infolist()
        names = [i.filename for i in infos]
        require(len(names) == len(approved) + 1 and set(names) == set(approved) | {MANIFEST}, "entry mismatch")
        total = 0
        for i in infos:
            mode = i.external_attr >> 16
            require(not i.is_dir() and stat.S_IFMT(mode) in (0, stat.S_IFREG)
                    and i.compress_type == zipfile.ZIP_STORED and not i.flag_bits & 1
                    and i.file_size == i.compress_size
                    and i.file_size <= (1024**2 if i.filename == MANIFEST else MAX_FILE), "unsafe archive entry")
            total += i.file_size
        require(total <= MAX_TOTAL + 1024**2, "archive too large")
        m = strict_json(z.read(MANIFEST))
        require(isinstance(m, dict) and set(m) == {"schema", "repository_id", "source_sha", "backup_id", "created_utc", "files"}
                and type(m["schema"]) is int and m["schema"] == 1 and type(m["repository_id"]) is int
                and m["repository_id"] == REPO_ID and m["source_sha"] == source_sha and m["backup_id"] == backup_id,
                "manifest identity mismatch")
        require(isinstance(m["created_utc"], str) and m["created_utc"].endswith("Z"), "invalid UTC timestamp")
        dt.datetime.fromisoformat(m["created_utc"][:-1] + "+00:00")
        data = {n: scan(z.read(n)) for n in sorted(approved)}
        require(sum(map(len, data.values())) <= MAX_TOTAL, "payload too large")
        expected = [{"path": n, "role": approved[n], "size": len(v), "sha256": sha(v)} for n, v in data.items()]
        require(m["files"] == expected, "manifest content mismatch")
    return data


def age_call(args, data):
    # Limit output even if a malicious input expands during decryption. No diagnostic leakage.
    with tempfile.TemporaryFile() as out:
        def bounds():
            resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_ARCHIVE + 1024**2, MAX_ARCHIVE + 1024**2))
        subprocess.run(["age", *args], input=data, stdout=out, stderr=subprocess.DEVNULL,
                       timeout=90, check=True, preexec_fn=bounds)
        out.seek(0)
        result = out.read(MAX_ARCHIVE + 1024**2 + 1)
        require(len(result) <= MAX_ARCHIVE + 1024**2, "age output too large")
        return result


def receipt(cipher, source_sha, backup_id):
    return {"schema": 1, "repository_id": REPO_ID, "source_sha": source_sha, "backup_id": backup_id,
            "cipher": "age-x25519", "size": len(cipher), "sha256": sha(cipher), "status": "local-only"}


def write_new(path, data):
    with Path(path).open("xb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def pack(source, approved, source_sha, backup_id, recipient, destination):
    destination = private_dir(destination)
    require(not any(destination.iterdir()), "destination not empty")
    require(re.fullmatch(r"age1[0-9a-z]{58}", recipient), "invalid public recipient")
    cipher = age_call(["-r", recipient], encode(source, approved, source_sha, backup_id))
    r = receipt(cipher, source_sha, backup_id)
    write_new(destination / "backup.age", cipher)
    write_new(destination / "receipt.json", json.dumps(r, sort_keys=True).encode())
    return r


def restore(source, approved, source_sha, backup_id, identity_file, destination):
    source, destination = private_dir(source), private_dir(destination)
    require(not any(destination.iterdir()), "destination not empty")
    p = Path(identity_file).absolute()
    s = p.lstat()
    require(p.resolve() == p and stat.S_ISREG(s.st_mode) and s.st_uid == os.geteuid()
            and s.st_nlink == 1 and not s.st_mode & 0o077 and s.st_size <= 4096, "unsafe identity file")
    cipher = read_file(source / "backup.age", MAX_ARCHIVE + 1024**2)
    r = strict_json(read_file(source / "receipt.json", 8192))
    require(r == receipt(cipher, source_sha, backup_id), "ciphertext receipt mismatch")
    data = decode(age_call(["-d", "-i", str(p)], cipher), approved, source_sha, backup_id)
    # All bytes verified before writing; failure during write leaves untrusted partial stage, never live data.
    for name, value in data.items():
        target = destination / name
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        write_new(target, value)
    return {"status": "verified-staging-only", "files": len(data), "bytes": sum(map(len, data.values()))}


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.src = self.root / "src"
        self.src.mkdir(mode=0o700)
        self.value = b'{"synthetic":true}'
        (self.src / "sample.json").write_bytes(self.value)
        self.approved = {"sample.json": "synthetic-fixture"}
        self.commit = "a" * 40
    def encode(self):
        return encode(self.src, self.approved, self.commit, "drill")
    def decode(self, raw, commit=None, bid="drill"):
        return decode(raw, self.approved, commit or self.commit, bid)
    def rewrite(self, raw, change):
        out = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(raw)) as src, zipfile.ZipFile(out, "w") as dst:
            for n in src.namelist():
                dst.writestr(n, change(n, src.read(n)))
        return out.getvalue()
    def test_roundtrip(self):
        self.assertEqual(self.decode(self.encode()), {"sample.json": self.value})
    def test_wrong_sha(self):
        with self.assertRaises(ValueError): self.decode(self.encode(), "b" * 40)
    def test_wrong_id(self):
        with self.assertRaises(ValueError): self.decode(self.encode(), bid="other")
    def test_wrong_repo(self):
        def change(n, v):
            return v.replace(str(REPO_ID).encode(), str(REPO_ID + 1).encode()) if n == MANIFEST else v
        with self.assertRaises(ValueError): self.decode(self.rewrite(self.encode(), change))
    def test_tamper(self):
        with self.assertRaises(ValueError): self.decode(self.rewrite(self.encode(), lambda n, v: b"{}" if n != MANIFEST else v))
    def test_extra(self):
        (self.src / "extra.txt").touch()
        with self.assertRaises(ValueError): self.encode()
    def test_secret(self):
        (self.src / "sample.json").write_bytes(b"-----BEGIN PRIVATE KEY-----")
        with self.assertRaises(ValueError): self.encode()
    def test_symlink(self):
        (self.src / "sample.json").unlink()
        (self.src / "sample.json").symlink_to("/dev/null")
        with self.assertRaises(ValueError): self.encode()
    def test_traversal(self):
        out = io.BytesIO(self.encode())
        with zipfile.ZipFile(out, "a") as z: z.writestr("../escape", "bad")
        with self.assertRaises(ValueError): self.decode(out.getvalue())
    def test_duplicate(self):
        import warnings
        out = io.BytesIO(self.encode())
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            with zipfile.ZipFile(out, "a") as z: z.writestr("sample.json", "bad")
        with self.assertRaises(ValueError): self.decode(out.getvalue())
    @unittest.skipUnless(shutil.which("age") and shutil.which("age-keygen"), "age not available")
    def test_age_roundtrip(self):
        key = self.root / "ephemeral-identity"
        subprocess.run(["age-keygen", "-o", str(key)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        recipient = subprocess.check_output(["age-keygen", "-y", str(key)], stderr=subprocess.DEVNULL, text=True).strip()
        cipher = age_call(["-r", recipient], self.encode())
        self.assertEqual(self.decode(age_call(["-d", "-i", str(key)], cipher)), {"sample.json": self.value})
        broken = cipher[:-1] + bytes([cipher[-1] ^ 1])
        with self.assertRaises(subprocess.CalledProcessError): age_call(["-d", "-i", str(key)], broken)


    @unittest.skipUnless(shutil.which("age") and shutil.which("age-keygen"), "age not available")
    def test_pack_restore_after_synthetic_source_loss(self):
        key = self.root / "rehearsal-identity"
        subprocess.run(["age-keygen", "-o", str(key)], stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, check=True)
        recipient = subprocess.check_output(["age-keygen", "-y", str(key)],
                                            stderr=subprocess.DEVNULL, text=True).strip()
        output = self.root / "backup"
        output.mkdir(mode=0o700)
        result = pack(self.src, self.approved, self.commit, "drill", recipient, output)
        self.assertEqual(result["status"], "local-only")
        # Remove only the synthetic source file created by this test.
        (self.src / "sample.json").unlink()
        self.src.rmdir()
        restored = self.root / "restored"
        restored.mkdir(mode=0o700)
        info = restore(output, self.approved, self.commit, "drill", key, restored)
        self.assertEqual(info["status"], "verified-staging-only")
        self.assertEqual((restored / "sample.json").read_bytes(), self.value)
        self.assertRaises(ValueError, restore, output, self.approved, self.commit,
                          "drill", key, restored)

    @unittest.skipUnless(shutil.which("age") and shutil.which("age-keygen"), "age not available")
    def test_wrong_identity_does_not_write_restore_stage(self):
        key = self.root / "original-identity"
        wrong = self.root / "wrong-identity"
        for identity_file in (key, wrong):
            subprocess.run(["age-keygen", "-o", str(identity_file)], stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, check=True)
        recipient = subprocess.check_output(["age-keygen", "-y", str(key)],
                                            stderr=subprocess.DEVNULL, text=True).strip()
        output, target = self.root / "backup", self.root / "target"
        output.mkdir(mode=0o700)
        target.mkdir(mode=0o700)
        pack(self.src, self.approved, self.commit, "drill", recipient, output)
        with self.assertRaises(subprocess.CalledProcessError):
            restore(output, self.approved, self.commit, "drill", wrong, target)
        self.assertFalse(any(target.iterdir()))


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("selftest")
    for cmd in ("pack", "restore"):
        q = sub.add_parser(cmd)
        for name in ("source", "destination", "allowlist", "source-sha", "backup-id"):
            q.add_argument("--" + name, required=True)
        q.add_argument("--recipient" if cmd == "pack" else "--identity-file", required=True)
    a = p.parse_args()
    if a.command == "selftest":
        return 0 if unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests)).wasSuccessful() else 1
    try:
        approved = strict_json(read_file(a.allowlist, 1024**2))
        result = (pack(a.source, approved, a.source_sha, a.backup_id, a.recipient, a.destination)
                  if a.command == "pack" else restore(a.source, approved, a.source_sha, a.backup_id, a.identity_file, a.destination))
        print(json.dumps(result))
        return 0
    except (ValueError, OSError, TypeError, KeyError, subprocess.SubprocessError, zipfile.BadZipFile):
        print('{"status":"blocked","error":"invalid input or local archive operation failed; do not use partial stage"}')
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
