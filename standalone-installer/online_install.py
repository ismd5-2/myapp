#!/usr/bin/env python3
"""Public HTTPS bootstrap client. Trust a pinned publisher before running payload code.

The current channel deliberately has no approved release/key. It fails before
host changes. A future signed release can use the existing opt-in lab executor;
this entry point does not certify or enable production/ingress/OS provisioning.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

BASE_URL = "https://test.quangit.pro/quangit-installer"
# Populate only after independent approval of the publisher's DER SPKI digest.
# A key/pin supplied by latest.json is never a trust anchor.
TRUSTED_PUBLISHER_KEY_SHA256 = ""
MAX_ZIP_BYTES = 128 * 1024 * 1024  # online installer tooling; images use registries
COMMIT = re.compile(r"[a-f0-9]{40}")
SHA = re.compile(r"[a-f0-9]{64}")


class InstallError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(relative: str, destination: Path, limit: int) -> None:
    if not re.fullmatch(r"(?:latest\.json|releases/[a-f0-9]{40}/[a-zA-Z.-]+)", relative):
        raise InstallError("Invalid installer URL")
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(BASE_URL + "/" + relative, timeout=30) as response:
            if response.status != 200:
                raise InstallError("Installer server did not return HTTP 200")
            with destination.open("xb") as output:
                destination.chmod(0o600)
                size = 0
                while chunk := response.read(64 * 1024):
                    size += len(chunk)
                    if size > limit:
                        raise InstallError("Installer download exceeds size limit")
                    output.write(chunk)
    except (OSError, ValueError) as exc:
        raise InstallError("Không tải được installer qua HTTPS hợp lệ; không có thay đổi hệ thống.") from exc


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_json(path: Path) -> dict:
    def unique(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise InstallError("Duplicate release metadata field")
            value[key] = item
        return value
    value = json.loads(path.read_bytes(), object_pairs_hook=unique)
    if not isinstance(value, dict):
        raise InstallError("Invalid release metadata")
    return value


def openssl(*args) -> bytes:
    try:
        result = subprocess.run(["openssl", *args], capture_output=True, timeout=20, check=True)
        return result.stdout
    except (OSError, subprocess.SubprocessError) as exc:
        raise InstallError("Publisher key/signature verification failed; no installation performed") from exc


def verified_release(directory: Path) -> tuple[dict, Path]:
    fetch("latest.json", directory / "latest.json", 8192)
    channel = load_json(directory / "latest.json")
    if type(channel.get("schemaVersion")) is not int or channel["schemaVersion"] != 1:
        raise InstallError("Unsupported installer channel")
    if channel.get("status") != "ready":
        raise InstallError("Chưa có bản cài được ký và phê duyệt. Máy chủ của bạn chưa bị thay đổi.")
    if not SHA.fullmatch(TRUSTED_PUBLISHER_KEY_SHA256):
        raise InstallError("Chưa cấu hình khóa publisher được phê duyệt; dừng trước khi cài đặt.")
    commit = channel.get("commit", "")
    if not isinstance(commit, str) or not COMMIT.fullmatch(commit):
        raise InstallError("Installer channel requires an exact release commit")
    prefix = "releases/" + commit + "/"
    for name, limit in (("statement.json", 65536), ("publisher-public.pem", 16384), ("publisher.sig", 64)):
        fetch(prefix + name, directory / name, limit)
    public_der = openssl("pkey", "-pubin", "-in", str(directory / "publisher-public.pem"), "-outform", "DER")
    # DER prefix encodes Ed25519 SPKI, not an arbitrary OpenSSL key algorithm.
    if (len(public_der) != 44 or public_der[:12].hex() != "302a300506032b6570032100"
            or hashlib.sha256(public_der).hexdigest() != TRUSTED_PUBLISHER_KEY_SHA256):
        raise InstallError("Publisher key differs from independently approved Ed25519 pin")
    if (directory / "publisher.sig").stat().st_size != 64:
        raise InstallError("Invalid Ed25519 signature length")
    openssl("pkeyutl", "-verify", "-pubin", "-inkey", str(directory / "publisher-public.pem"),
            "-rawin", "-in", str(directory / "statement.json"), "-sigfile", str(directory / "publisher.sig"))
    statement = load_json(directory / "statement.json")
    if (statement.get("schemaVersion") != 2 or statement.get("kind") != "quangit-standalone-publisher-v2"
            or statement.get("repository") != "issha-1/myapp" or statement.get("commit") != commit):
        raise InstallError("Signed statement does not match the requested release")
    for name, field, limit in (("release.zip", "zipSha256", MAX_ZIP_BYTES),
                                ("image-receipt.json", "imageReceiptSha256", 65536)):
        expected = statement.get(field, "")
        if not isinstance(expected, str) or not SHA.fullmatch(expected):
            raise InstallError("Signed release checksum missing")
        fetch(prefix + name, directory / name, limit)
        if sha(directory / name) != expected:
            raise InstallError("Signed release checksum mismatch; no payload was executed")
    # No downloaded Python is imported before publisher signature + ZIP hash.
    code = directory / "verified-code"
    code.mkdir(mode=0o700)
    with zipfile.ZipFile(directory / "release.zip") as archive:
        members = archive.infolist()
        if (len(members) > 1001 or len({i.filename for i in members}) != len(members)
                or sum(i.file_size for i in members) > MAX_ZIP_BYTES):
            raise InstallError("Invalid online installer ZIP inventory")
        for item in members:
            parts = item.filename.split("/")
            if (any(part in ("", ".", "..") for part in parts) or "\\" in item.filename
                    or stat.S_ISLNK(item.external_attr >> 16)
                    or (item.filename != "manifest.json" and not item.filename.startswith("payload/standalone-installer/"))):
                raise InstallError("Unsafe installer ZIP entry")
        archive.extractall(code)
    return statement, code / "payload/standalone-installer"


def execute(statement: dict, modules: Path, archive: Path, args) -> dict:
    # These modules are authenticated by the independently pinned signature and
    # ZIP hash above. Existing transport/preflight/apply gates remain unchanged.
    sys.path.insert(0, str(modules))
    distribution = importlib.import_module("distribution")
    publisher = importlib.import_module("release_publisher")
    auditor = importlib.import_module("publication_audit")
    manifest = distribution.verify_bundle(archive)
    with zipfile.ZipFile(archive) as bundle:
        manifest_sha = hashlib.sha256(bundle.read("manifest.json")).hexdigest()
    if (manifest["commit"] != statement["commit"]
            or manifest["registryImages"] != auditor.validate_images(statement, statement["commit"])
            or manifest_sha != statement.get("zipManifestSha256")):
        raise InstallError("Signed statement and release manifest disagree")
    publisher.validated_receipt(load_json(archive.parent / "image-receipt.json"), statement["commit"],
                                statement["registryImages"], statement["sourceChecksums"])
    publisher.verify_oci(statement)  # fail closed: real gh/Sigstore verification
    if args.check:
        return {"status": "signed-release-verified", "commit": statement["commit"], "changesApplied": False}
    if not args.domain:
        if not sys.stdin.isatty():
            raise InstallError("Supply --domain app.example.com")
        args.domain = input("Tên miền QuangIT mới (ví dụ app.example.com): ").strip()
    workflow = importlib.import_module("workflow")
    with tempfile.TemporaryDirectory(prefix="quangit-install-") as temp:
        parent = Path(temp)
        options = argparse.Namespace(source="offline", domain=args.domain, commit=statement["commit"],
                    bundle=archive, sha256=statement["zipSha256"], url=None, repo=None,
                    prepare=False, workspace=None)
        preview = workflow.build_workflow(options)
        if args.dry_run:
            return preview
        if not args.experimental_lab:
            raise InstallError("Bản cài hiện chỉ hỗ trợ lab: dùng --experimental-lab; production chưa được chứng nhận.")
        if os.geteuid() != 0:
            raise InstallError("Run the lab installation as root")
        apply_engine = importlib.import_module("apply_engine")
        # Keep the pre-existing, explicit local lab authorization gate. The
        # network entry point never creates that marker or authorizes a host.
        _, _, marker, fixture = apply_engine.lab_paths()
        apply_engine.check_lab_marker(marker, fixture)
        confirmation = "INSTALL-STANDALONE:" + args.domain + ":" + statement["commit"]
        if not sys.stdin.isatty():
            raise InstallError("Open an interactive terminal to review and confirm installation")
        print(json.dumps(preview, indent=2, sort_keys=True))
        if input("Nhập " + confirmation + " để cài vào lab: ").strip() != confirmation:
            raise InstallError("Installation cancelled; no containers started")
        options.prepare = True
        options.workspace = parent / "workspace"
        workflow.build_workflow(options)
        return apply_engine.apply(argparse.Namespace(domain=args.domain, commit=statement["commit"],
            stage=options.workspace / "release", prepared=options.workspace / "config",
            experimental_lab=True, confirm=confirmation))


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="QuangIT HTTPS installer — verified release required")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--check", action="store_true", help="Verify release only, no installation")
    action.add_argument("--dry-run", action="store_true", help="Verify release and preview host plan")
    parser.add_argument("--domain")
    parser.add_argument("--experimental-lab", action="store_true")
    args = parser.parse_args(argv)
    os.umask(0o077)
    try:
        with tempfile.TemporaryDirectory(prefix="quangit-bootstrap-") as temp:
            directory = Path(temp)
            statement, modules = verified_release(directory)
            result = execute(statement, modules, directory / "release.zip", args)
            print(json.dumps(result, sort_keys=True))
        return 0
    except Exception as exc:
        # Never echo subprocess logs, registry credentials or raw server bodies.
        message = str(exc) if isinstance(exc, InstallError) else "Xác minh/cài đặt thất bại; kiểm tra gate và dependency của installer."
        print("ERROR: " + message, file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
