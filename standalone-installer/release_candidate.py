#!/usr/bin/env python3
"""Prepare and verify a *signable* Application release evidence statement.

This is not a build or deploy command. Ed25519 signature verification binds an
independently trusted publisher key to the exact ZIP, source checkout, and OCI
references. It cannot establish that published OCI images were built from the
claimed commit; that requires separate CI registry provenance and verification.
"""
from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import zipfile

COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
VERSION_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?$")
OCI_RE = re.compile(r"^[a-z0-9][a-z0-9._/-]+@sha256:[0-9a-f]{64}$")
IMAGES = ("app", "mongodb", "redis")
SOURCES = ("Dockerfile", "package-lock.json")
MAX_FILES = 1000
MAX_ZIP_BYTES = 12 * 1024 ** 3
MAX_MANIFEST_BYTES = 1024 * 1024
CHUNK = 1024 * 1024
ED25519_SPKI = bytes.fromhex("302a300506032b6570032100")


class ReleaseError(Exception):
    pass


def run(argv: list[str], *, timeout: int = 30, cwd: Path | None = None) -> bytes:
    try:
        result = subprocess.run(argv, cwd=cwd, capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ReleaseError("Required local verification tool unavailable or timed out") from exc
    if result.returncode != 0:
        raise ReleaseError("Local verification failed: " + Path(argv[0]).name)
    return result.stdout


def sha_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha_file(file: Path) -> str:
    result = hashlib.sha256()
    with file.open("rb") as source:
        for piece in iter(lambda: source.read(CHUNK), b""):
            result.update(piece)
    return result.hexdigest()


def canonical(data: dict) -> bytes:
    return (json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode("ascii")


def private_regular(path: Path) -> None:
    if not path.is_absolute() or path.is_symlink() or path.resolve() != path:
        raise ReleaseError("Input must be a non-symlink absolute path")
    if not path.is_file() or not stat.S_ISREG(path.lstat().st_mode):
        raise ReleaseError("Input must be a regular file")


def safe_root(root: Path) -> None:
    if not root.is_absolute() or root.is_symlink() or root.resolve() != root or not root.is_dir():
        raise ReleaseError("Source root must be an absolute non-symlink directory")


def source_evidence(root: Path, repo: str, commit: str) -> dict:
    safe_root(root)
    git_root = run(["git", "-C", str(root), "rev-parse", "--show-toplevel"]).decode().strip()
    if Path(git_root).resolve() != root:
        raise ReleaseError("Source directory must be the Git checkout root")
    remote = run(["git", "-C", str(root), "config", "--get", "remote.origin.url"]).decode().strip()
    approved_remotes = {f"https://github.com/{repo}", f"https://github.com/{repo}.git",
                        f"git@github.com:{repo}", f"git@github.com:{repo}.git"}
    if remote not in approved_remotes:
        raise ReleaseError("Source Git origin is not the expected repository")
    current = run(["git", "-C", str(root), "rev-parse", "HEAD"]).decode().strip()
    if current != commit:
        raise ReleaseError("Source checkout HEAD differs from release commit")
    if run(["git", "-C", str(root), "status", "--porcelain", "--untracked-files=all"]).strip():
        raise ReleaseError("Source checkout is dirty; use a clean pinned commit")
    files = {}
    for name in SOURCES:
        file = root / name
        private_regular(file)
        files[name] = sha_file(file)
    return files


def valid_path(name: str) -> bool:
    if not name or name.startswith("/") or "\\" in name or "\x00" in name or ":" in name:
        return False
    bits = name.split("/")
    return len(bits) >= 2 and bits[0] == "payload" and all(p not in ("", ".", "..") for p in bits)


def verified_bundle(bundle: Path, commit: str) -> dict:
    private_regular(bundle)
    if not COMMIT_RE.fullmatch(commit):
        raise ReleaseError("Expected exact 40-character release commit")
    try:
        with zipfile.ZipFile(bundle, "r") as archive:
            infos = archive.infolist()
            if len(infos) > MAX_FILES + 1:
                raise ReleaseError("Too many ZIP entries")
            names = {}
            total = 0
            for item in infos:
                name = item.filename
                if name in names or (name != "manifest.json" and not valid_path(name)):
                    raise ReleaseError("Duplicate or unsafe ZIP entry")
                if item.is_dir() or stat.S_ISLNK(item.external_attr >> 16) or item.flag_bits & 1:
                    raise ReleaseError("ZIP directories, symlinks and encryption are unsupported")
                if item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                    raise ReleaseError("Unsupported ZIP compression")
                total += item.file_size
                if total > MAX_ZIP_BYTES:
                    raise ReleaseError("ZIP too large")
                names[name] = item
            if "manifest.json" not in names or names["manifest.json"].file_size > MAX_MANIFEST_BYTES:
                raise ReleaseError("Missing or oversized release manifest")
            try:
                manifest = json.loads(archive.read("manifest.json"))
            except (ValueError, UnicodeError) as exc:
                raise ReleaseError("Invalid release manifest JSON") from exc
            if not isinstance(manifest, dict) or manifest.get("schemaVersion") != 1:
                raise ReleaseError("Unsupported release manifest schema")
            if manifest.get("commit") != commit or not VERSION_RE.fullmatch(str(manifest.get("version", ""))):
                raise ReleaseError("Release version/commit mismatch")
            files = manifest.get("files")
            if not isinstance(files, dict) or not files or len(files) > MAX_FILES:
                raise ReleaseError("Invalid file inventory")
            if set(names) != set(files) | {"manifest.json"}:
                raise ReleaseError("ZIP files differ from release manifest")
            for name, meta in files.items():
                if not valid_path(name) or not isinstance(meta, dict):
                    raise ReleaseError("Unsafe manifest file record")
                if not SHA_RE.fullmatch(str(meta.get("sha256", ""))):
                    raise ReleaseError("Invalid file SHA-256")
                length = meta.get("bytes")
                if type(length) is not int or length < 0 or names[name].file_size != length:
                    raise ReleaseError("Invalid file size")
                digest = hashlib.sha256()
                with archive.open(name) as src:
                    for piece in iter(lambda: src.read(CHUNK), b""):
                        digest.update(piece)
                if digest.hexdigest() != meta["sha256"]:
                    raise ReleaseError("ZIP payload checksum mismatch")
            images = manifest.get("registryImages")
            if not isinstance(images, dict) or set(images) != set(IMAGES):
                raise ReleaseError("Three registry images are required")
            if any(not isinstance(images[key], str) or not OCI_RE.fullmatch(images[key]) for key in IMAGES):
                raise ReleaseError("Each OCI image must be pinned by immutable sha256")
            if manifest.get("images", {}):
                raise ReleaseError("Offline TAR deployment is not certified by this release gate")
            return {"version": manifest["version"], "registryImages": images,
                    "zipSha256": sha_file(bundle), "zipManifestSha256": sha_bytes(archive.read("manifest.json"))}
    except (OSError, zipfile.BadZipFile, RuntimeError, EOFError) as exc:
        raise ReleaseError("Unreadable or corrupt release ZIP") from exc


def expected_statement(bundle: Path, root: Path, repo: str, commit: str) -> dict:
    if not REPO_RE.fullmatch(repo) or repo.startswith(".") or ".." in repo:
        raise ReleaseError("Repository identity must be OWNER/REPO")
    if not COMMIT_RE.fullmatch(commit):
        raise ReleaseError("40-character commit SHA required")
    evidence = verified_bundle(bundle, commit)
    sources = source_evidence(root, repo, commit)
    return {"schemaVersion": 1, "kind": "quangit-standalone-signed-release-candidate-v1",
            "repository": repo, "commit": commit, "version": evidence["version"],
            "zipSha256": evidence["zipSha256"], "zipManifestSha256": evidence["zipManifestSha256"],
            "registryImages": evidence["registryImages"], "sourceChecksums": sources,
            "claims": {"ciBuildVerified": False, "registryAvailabilityVerified": False,
                       "runtimeTested": False, "productionCertified": False}}


def refuse_output(out: Path) -> None:
    if not out.is_absolute() or out.is_symlink() or out.exists() or out.resolve() != out:
        raise ReleaseError("Output must be a new non-symlink absolute directory")
    parent = out.parent
    if not parent.is_dir() or parent.is_symlink() or parent.resolve() != parent:
        raise ReleaseError("Output parent must be an existing direct directory")
    if parent.stat().st_mode & 0o022:
        raise ReleaseError("Output parent cannot be group/world-writable")
    for forbidden in (Path("/etc"), Path("/usr"), Path("/var"), Path("/www"), Path("/opt"), Path("/root")):
        if out == forbidden or forbidden in out.parents:
            raise ReleaseError("System/production target is forbidden")


def publish_new(src: Path, dst: Path) -> None:
    libc = ctypes.CDLL(None, use_errno=True)
    func = getattr(libc, "renameat2", None)
    if not func:
        raise ReleaseError("Linux renameat2 no-overwrite atomic publish required")
    func.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
    func.restype = ctypes.c_int
    if func(-100, os.fsencode(src), -100, os.fsencode(dst), 1):
        raise ReleaseError("Refusing to overwrite output that appeared")


def write_new(path: Path, data: bytes) -> None:
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(fd, "wb") as file:
        file.write(data)
        file.flush()
        os.fsync(file.fileno())


def prepare(bundle: Path, root: Path, repo: str, commit: str, out: Path) -> dict:
    refuse_output(out)
    stmt = expected_statement(bundle, root, repo, commit)
    with tempfile.TemporaryDirectory(prefix=".quangit-release-evidence-", dir=out.parent) as tmp:
        candidate = Path(tmp) / "candidate"
        candidate.mkdir(mode=0o700)
        write_new(candidate / "statement.json", canonical(stmt))
        receipt = {"phase": "unsigned-signable-candidate", "signaturePresent": False,
                   "cryptographicVerificationPerformed": False, "registryVerified": False,
                   "appImageBuildProvenanceVerified": False, "productionCertified": False,
                   "readyToDeploy": False}
        write_new(candidate / "receipt.json", canonical(receipt))
        refuse_output(out)
        publish_new(candidate, out)
    return {**receipt, "prepared": True, "candidatePath": str(out),
            "statementSha256": sha_file(out / "statement.json")}


def public_key_der(pubkey: Path) -> bytes:
    private_regular(pubkey)
    data = run(["openssl", "pkey", "-pubin", "-in", str(pubkey), "-outform", "DER"])
    if len(data) != 44 or not data.startswith(ED25519_SPKI):
        raise ReleaseError("Publisher key must be Ed25519 SPKI")
    return data


def verify_signature(statement: Path, signature: Path, public_key: Path, trusted_pubkey_sha256: str) -> None:
    private_regular(statement)
    private_regular(signature)
    if not SHA_RE.fullmatch(trusted_pubkey_sha256):
        raise ReleaseError("Independently trusted Ed25519 public-key DER SHA-256 is mandatory")
    if sha_bytes(public_key_der(public_key)) != trusted_pubkey_sha256:
        raise ReleaseError("Publisher public-key SHA-256 does not match trust pin")
    if signature.stat().st_size != 64:
        raise ReleaseError("Ed25519 signature must be 64 bytes")
    run(["openssl", "pkeyutl", "-verify", "-pubin", "-inkey", str(public_key), "-rawin",
         "-in", str(statement), "-sigfile", str(signature)])


def verify(bundle: Path, root: Path, repo: str, commit: str, statement: Path,
           signature: Path, public_key: Path, trusted_pubkey_sha256: str) -> dict:
    private_regular(statement)
    if statement.stat().st_size > 65536:
        raise ReleaseError("Oversized provenance statement")
    raw = statement.read_bytes()
    try:
        content = json.loads(raw)
    except (ValueError, UnicodeError) as exc:
        raise ReleaseError("Invalid provenance JSON") from exc
    expected = expected_statement(bundle, root, repo, commit)
    if content != expected or raw != canonical(expected):
        raise ReleaseError("Signed statement differs from independently checked release inputs")
    verify_signature(statement, signature, public_key, trusted_pubkey_sha256)
    return {"status": "signed-statement-verified", "commit": commit,
            "zipSha256": expected["zipSha256"], "imageDigests": expected["registryImages"],
            "publisherSignatureVerified": True, "trustedPublisherKeyMatched": True,
            "registryAvailabilityVerified": False, "ciImageBuildProvenanceVerified": False,
            "runtimeTested": False, "productionCertified": False, "readyToDeploy": False,
            "hostServicesChanged": False}


def main() -> int:
    parser = argparse.ArgumentParser(description="Application Standalone signed release candidate verifier (no build/publish/deploy)")
    parser.add_argument("--repository", required=True, help="Expected GitHub OWNER/REPO")
    parser.add_argument("--commit", required=True, help="Independent exact source Git commit")
    parser.add_argument("--source-root", type=Path, required=True, help="Clean checkout of exact Git commit")
    parser.add_argument("--bundle", type=Path, required=True, help="Existing verified release ZIP")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--prepare", action="store_true")
    group.add_argument("--verify", action="store_true")
    parser.add_argument("--output", type=Path, help="New private output dir (prepare only)")
    parser.add_argument("--statement", type=Path)
    parser.add_argument("--signature", type=Path)
    parser.add_argument("--public-key", type=Path)
    parser.add_argument("--trusted-key-sha256")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        if args.prepare:
            if not args.output or any((args.statement, args.signature, args.public_key, args.trusted_key_sha256)):
                raise ReleaseError("Prepare requires --output only; cannot accept signing arguments")
            result = prepare(args.bundle, args.source_root, args.repository, args.commit, args.output)
        else:
            if args.output or not all((args.statement, args.signature, args.public_key, args.trusted_key_sha256)):
                raise ReleaseError("Verify requires statement, signature, public-key, trusted-key-sha256 only")
            result = verify(args.bundle, args.source_root, args.repository, args.commit, args.statement,
                            args.signature, args.public_key, args.trusted_key_sha256)
        print(json.dumps(result, sort_keys=True, indent=None if args.json else 2))
        return 0
    except (ReleaseError, OSError, ValueError, TypeError, KeyError) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
