#!/usr/bin/env python3
"""Application Standalone v0.2 artifact transport; no installation or service mutation.

Online: HTTPS bundle URL + independently pinned SHA-256.
Offline: verified ZIP bundle on local disk.
Developer: checkout exact Git SHA from an approved GitHub URL or local fixture.

`--verify` downloads/reads into ephemeral storage only; `--prepare` atomically
stages a release in the specified new directory, but never runs its contents.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile

SCHEMA = 1
MAX_FILES = 1000
MAX_BYTES = 12 * 1024**3  # cap total uncompressed bundle size
MAX_FETCH_BYTES = MAX_BYTES + 1024 * 1024
CHUNK = 1024 * 1024
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
IMAGE_NAMES = ("app", "mongodb", "redis")
OCI_REF_RE = re.compile(r"^[a-z0-9][a-z0-9._/-]+@sha256:[0-9a-f]{64}$")


class DistributionError(Exception):
    pass


def digest_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_relative(path: str) -> str:
    if not isinstance(path, str) or not path or "\\" in path or "\x00" in path:
        raise DistributionError("Invalid bundle path")
    pure = PurePosixPath(path)
    if (pure.is_absolute() or ".." in pure.parts or any(x in ("", ".") for x in path.split("/"))
            or ":" in path or path.startswith("/")):
        raise DistributionError("Unsafe bundle path: " + repr(path))
    return path


def manifest_from_zip(archive: zipfile.ZipFile) -> tuple[dict, dict[str, zipfile.ZipInfo]]:
    infos = archive.infolist()
    if len(infos) > MAX_FILES + 1:
        raise DistributionError("Too many ZIP members")
    names: dict[str, zipfile.ZipInfo] = {}
    size = 0
    for info in infos:
        name = validate_relative(info.filename)
        if name in names:
            raise DistributionError("Duplicate ZIP entry: " + name)
        if info.is_dir() or stat.S_ISLNK(info.external_attr >> 16):
            raise DistributionError("Directory/symlink ZIP entries not supported: " + name)
        if info.flag_bits & 1:
            raise DistributionError("Encrypted ZIP entries not supported")
        if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise DistributionError("Unsupported ZIP compression")
        size += info.file_size
        if size > MAX_BYTES:
            raise DistributionError("Uncompressed ZIP size exceeds the safety limit")
        names[name] = info
    if "manifest.json" not in names:
        raise DistributionError("Missing manifest.json")
    if names["manifest.json"].file_size > 1024 * 1024:
        raise DistributionError("Manifest exceeds 1 MiB")
    try:
        manifest = json.loads(archive.read("manifest.json"))
    except (ValueError, UnicodeError) as exc:
        raise DistributionError("Invalid manifest JSON") from exc
    if not isinstance(manifest, dict) or manifest.get("schemaVersion") != SCHEMA:
        raise DistributionError("Unsupported bundle schema")
    if not isinstance(manifest.get("version"), str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?", manifest["version"]):
        raise DistributionError("Invalid version")
    if not isinstance(manifest.get("commit"), str) or not COMMIT_RE.fullmatch(manifest["commit"]):
        raise DistributionError("Invalid pinned commit SHA")
    files = manifest.get("files")
    if not isinstance(files, dict) or not files or len(files) > MAX_FILES:
        raise DistributionError("Manifest file index missing or too large")
    expected_paths = set()
    for name, meta in files.items():
        validate_relative(name)
        if not name.startswith("payload/") or name in ("payload/", "payload/release-manifest.json"):
            raise DistributionError("Only payload/* members are allowed")
        if not isinstance(meta, dict) or not SHA_RE.fullmatch(str(meta.get("sha256", ""))):
            raise DistributionError("Invalid file checksum: " + name)
        if not isinstance(meta.get("bytes"), int) or meta["bytes"] < 0:
            raise DistributionError("Invalid file byte length: " + name)
        expected_paths.add(name)
    if set(names) != expected_paths | {"manifest.json"}:
        raise DistributionError("ZIP entries do not match the signed file inventory")
    images = manifest.get("images", {})
    if not isinstance(images, dict) or set(images).difference(IMAGE_NAMES):
        raise DistributionError("Invalid image inventory")
    for name, image in images.items():
        if not isinstance(image, dict) or not isinstance(image.get("file"), str):
            raise DistributionError("Malformed image descriptor")
        if image["file"] not in files or not image["file"].startswith("payload/images/"):
            raise DistributionError("Image file absent from payload: " + name)
    registry = manifest.get("registryImages", {})
    if not isinstance(registry, dict) or set(registry).difference(IMAGE_NAMES):
        raise DistributionError("Invalid registry image inventory")
    if registry and set(registry) != set(IMAGE_NAMES):
        raise DistributionError("Registry image inventory requires all three services")
    for name, image_ref in registry.items():
        if not isinstance(image_ref, str) or not OCI_REF_RE.fullmatch(image_ref):
            raise DistributionError("Unpinned or invalid OCI image: " + name)
    runtime_images(registry, manifest.get("registryMirrors", {}))
    return manifest, names


def runtime_images(registry: dict, mirrors: dict) -> dict:
    if not isinstance(mirrors, dict) or set(mirrors).difference({"app"}):
        raise DistributionError("Only the approved immutable app mirror is supported")
    result = dict(registry)
    if "app" in mirrors:
        original = registry.get("app", "")
        if not isinstance(original, str) or "@sha256:" not in original:
            raise DistributionError("App mirror has no original immutable image")
        expected = {host + "/" + package + "@" + original.split("@", 1)[1]
                    for host in VPS_MIRRORS for package in ("ismd5-standalone", "quangit-standalone")}
        candidate = mirrors["app"]
        if not isinstance(candidate, str) or candidate not in expected or not OCI_REF_RE.fullmatch(candidate):
            raise DistributionError("App mirror changes the approved registry or image digest")
        result["app"] = candidate
    return result


VPS_MIRRORS = ("test.quangit.pro", "lab.quangit.pro")
OFFLINE_REGISTRY = "127.0.0.1:39100"


def image_locations(images: dict, host: str) -> dict:
    if host not in (*VPS_MIRRORS, OFFLINE_REGISTRY):
        raise DistributionError("Unapproved Standalone image mirror")
    return {service: f"{host}/ismd5-standalone@{ref.split('@', 1)[1]}" for service, ref in images.items()}


def selected_images(manifest: dict, selection=None) -> dict:
    images = manifest["registryImages"]
    signed_default = runtime_images(images, manifest.get("registryMirrors", {}))
    if selection is None:
        return signed_default
    choices = [images, signed_default, *(image_locations(images, host) for host in (*VPS_MIRRORS, OFFLINE_REGISTRY))]
    if not isinstance(selection, dict) or set(selection) != set(images) or any(
        ref not in {choice[service] for choice in choices} for service, ref in selection.items()
    ):
        raise DistributionError("Runtime image differs from the authenticated release digest or registry")
    return selection


def verify_bundle(path: Path) -> dict:
    with zipfile.ZipFile(path, "r", allowZip64=True) as archive:
        manifest, names = manifest_from_zip(archive)
        for name, meta in manifest["files"].items():
            info = names[name]
            if info.file_size != meta["bytes"]:
                raise DistributionError("Size mismatch: " + name)
            digest = hashlib.sha256()
            with archive.open(info, "r") as stream:
                for chunk in iter(lambda: stream.read(CHUNK), b""):
                    digest.update(chunk)
            if digest.hexdigest() != meta["sha256"]:
                raise DistributionError("SHA-256 mismatch: " + name)
        return manifest


def reject_unsafe_target(target: Path) -> None:
    if not target.is_absolute():
        raise DistributionError("--target must be an absolute path")
    if target.exists() or target.is_symlink():
        raise DistributionError("Target already exists: refusing overwrite")
    if not target.parent.is_dir() or target.parent.is_symlink():
        raise DistributionError("Target parent must be a pre-existing, non-symlink directory")
    if target.parent.resolve() != target.parent:
        raise DistributionError("Target parent must not traverse symlinks")
    for restricted in (Path("/etc"), Path("/usr"), Path("/var"), Path("/www"), Path("/opt"), Path("/root")):
        if target == restricted or restricted in target.parents:
            raise DistributionError("Staging into system/production directories is disabled")


def prepare_bundle(path: Path, target: Path) -> dict:
    reject_unsafe_target(target)
    manifest = verify_bundle(path)
    with tempfile.TemporaryDirectory(prefix=".ismd5-staging-", dir=target.parent) as tmp:
        staging = Path(tmp) / "payload"
        staging.mkdir(mode=0o700)
        with zipfile.ZipFile(path, "r") as archive:
            for name in manifest["files"]:
                relative = name.removeprefix("payload/")
                destination = staging / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(name) as source, destination.open("xb") as output:
                    shutil.copyfileobj(source, output, CHUNK)
                destination.chmod(0o600)
        # Stored provenance is useful when reviewing the stage but no executable is run.
        (staging / "release-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        (staging / "release-manifest.json").chmod(0o600)
        reject_unsafe_target(target)
        staging.rename(target)
    return manifest


def download(url: str, destination: Path) -> None:
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise DistributionError("Online bundles require HTTPS URL without embedded credentials")

    class HttpsOnly(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            dest = urllib.parse.urlsplit(newurl)
            if dest.scheme != "https" or not dest.hostname or dest.username or dest.password:
                raise DistributionError("Unsafe redirect: HTTPS required")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    handler = urllib.request.build_opener(HttpsOnly())
    try:
        with handler.open(urllib.request.Request(url, headers={"User-Agent": "Application-Standalone-Installer/0.2"}), timeout=60) as source:
            size = 0
            with destination.open("xb") as output:
                while True:
                    chunk = source.read(CHUNK)
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > MAX_FETCH_BYTES:
                        raise DistributionError("Online download exceeded size limit")
                    output.write(chunk)
    except (urllib.error.URLError, TimeoutError) as exc:
        raise DistributionError("Unable to download bundle over HTTPS") from exc


def prepare_online(url: str, expected_sha: str, target: Path | None) -> dict:
    if not SHA_RE.fullmatch(expected_sha):
        raise DistributionError("Online source requires independently pinned 64-character SHA-256")
    with tempfile.TemporaryDirectory(prefix="ismd5-transport-") as temp:
        download(url, Path(temp) / "bundle.zip")
        archive = Path(temp) / "bundle.zip"
        if digest_file(archive) != expected_sha:
            raise DistributionError("Remote ZIP hash mismatch; refusing bundle")
        return prepare_bundle(archive, target) if target else verify_bundle(archive)


def validate_repo(repo: str) -> None:
    # Remote SCM sources must be explicit GitHub URLs, no embedded tokens/options.
    allowed = re.fullmatch(r"https://github\.com/[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+(?:\.git)?", repo)
    allowed_ssh = re.fullmatch(r"git@github\.com:[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+(?:\.git)?", repo)
    if allowed or allowed_ssh:
        return
    path = Path(repo)
    if not path.is_absolute() or not path.is_dir():
        raise DistributionError("Developer source must be a GitHub URL or absolute local git repository")


def git(args: list[str], cwd: Path | None = None) -> str:
    try:
        result = subprocess.run(["git", "-c", "core.hooksPath=/dev/null", *args], cwd=cwd,
                                text=True, capture_output=True, timeout=180, check=True,
                                env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
    except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
        raise DistributionError("Git operation failed; verify repository access and commit") from exc
    return result.stdout.strip()


def prepare_developer(repo: str, commit: str, target: Path | None) -> dict:
    validate_repo(repo)
    if not COMMIT_RE.fullmatch(commit):
        raise DistributionError("Developer source requires exact 40-character commit SHA")
    if target:
        reject_unsafe_target(target)
    with tempfile.TemporaryDirectory(prefix="ismd5-git-") as temp:
        checkout = Path(temp) / "checkout"
        git(["init", "--quiet", str(checkout)])
        git(["remote", "add", "origin", repo], checkout)
        git(["fetch", "--quiet", "--depth", "1", "--no-tags", "origin", commit], checkout)
        actual = git(["rev-parse", "FETCH_HEAD"], checkout)
        if actual != commit:
            raise DistributionError("Git fetched a different commit")
        git(["checkout", "--quiet", "--detach", commit], checkout)
        if not (checkout / "standalone-installer" / "install.sh").is_file():
            raise DistributionError("Repository does not include Application Installer")
        if target:
            # Do not follow a symlink from the checkout into the host filesystem.
            if any(item.is_symlink() for item in checkout.rglob("*") if ".git" not in item.parts):
                raise DistributionError("Developer checkout contains symlinks; refusing to stage")
            # Do not retain credentials in .git/config, or Git metadata at all.
            (checkout / ".git").rename(Path(temp) / ".git-discarded")
            reject_unsafe_target(target)
            with tempfile.TemporaryDirectory(prefix=".ismd5-git-stage-", dir=target.parent) as stage:
                stage_dir = Path(stage) / "source"
                shutil.copytree(checkout, stage_dir, symlinks=False)
                reject_unsafe_target(target)
                stage_dir.rename(target)
        return {"schemaVersion": 1, "version": "developer", "commit": actual,
                "source": "github-pinned", "offlinePayloadComplete": False}


def summarize(manifest: dict, source: str, prepared: bool) -> dict:
    images = manifest.get("images", {})
    return {"status": "verified", "source": source, "version": manifest["version"],
            "commit": manifest["commit"], "imagesPresent": sorted(images),
            "offlinePayloadComplete": set(images) == set(IMAGE_NAMES),
            "registryImagesPinned": set(manifest.get("registryImages", {})) == set(IMAGE_NAMES),
            "prepared": prepared, "hostServicesChanged": False,
            "installerExecuted": False}


def main() -> int:
    parser = argparse.ArgumentParser(description="Application Standalone verified artifact transport (no installation)")
    parser.add_argument("--source", choices=["online", "offline", "developer"], required=True)
    parser.add_argument("--url", help="HTTPS URL of bundle ZIP (online mode)")
    parser.add_argument("--sha256", help="Expected SHA-256 of online ZIP (out-of-band pin)")
    parser.add_argument("--bundle", type=Path, help="Offline ZIP path")
    parser.add_argument("--repo", help="GitHub repository URL or absolute local Git path")
    parser.add_argument("--commit", help="Full 40-character commit SHA")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--verify", action="store_true")
    group.add_argument("--prepare", action="store_true")
    parser.add_argument("--target", type=Path, help="New staging directory; required only with --prepare")
    args = parser.parse_args()
    try:
        if args.prepare != (args.target is not None):
            raise DistributionError("--prepare requires --target; --verify forbids --target")
        if args.source == "online":
            if not args.url or not args.sha256 or args.bundle or args.repo or args.commit:
                raise DistributionError("Online mode needs --url and --sha256 only")
            manifest = prepare_online(args.url, args.sha256, args.target)
        elif args.source == "offline":
            if not args.bundle or args.url or args.sha256 or args.repo or args.commit:
                raise DistributionError("Offline mode needs --bundle only")
            manifest = prepare_bundle(args.bundle, args.target) if args.prepare else verify_bundle(args.bundle)
        else:
            if not args.repo or not args.commit or args.url or args.sha256 or args.bundle:
                raise DistributionError("Developer mode needs --repo and --commit only")
            manifest = prepare_developer(args.repo, args.commit, args.target)
        print(json.dumps(summarize(manifest, args.source, args.prepare), sort_keys=True))
        return 0
    except (DistributionError, OSError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
