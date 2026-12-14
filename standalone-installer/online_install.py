#!/usr/bin/env python3
"""Verify a signed exact-source release before starting a standalone HTTPS installation.

The public channel and optional lab candidate use the same pinned publisher,
source/image provenance and readiness/migration checks. Check and dry-run modes
make no host-service changes; installation requires local y/n confirmation.
The application's existing HTTPS /setup page creates the first administrator.
"""
from __future__ import annotations

import argparse
import base64
import contextlib
import fcntl
import hashlib
import importlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tarfile
import io
import tempfile
import urllib.request
import urllib.error
import http.client
import ssl
import shutil
import urllib.parse
import zipfile

VPS_HOSTS = ("test.quangit.pro", "lab.quangit.pro")
CLOUD_HOST = "install.quangit.pro"
HOSTS = (*VPS_HOSTS, CLOUD_HOST)
REPO_SLUG = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}")
REPO_ID = re.compile(r"[1-9][0-9]{0,15}")
# Use names and IDs from a single source, even with partial configuration.
_PREFIX = "" if any(key in os.environ for key in (
    "GITHUB_REPOSITORY", "GITHUB_REPOSITORY_ID", "GITHUB_REPOSITORY_OWNER_ID"
)) else "UPDATE_"
REPOSITORY = os.environ.get(_PREFIX + "GITHUB_REPOSITORY", "")
REPOSITORY_ID = os.environ.get(_PREFIX + "GITHUB_REPOSITORY_ID", "")
CLOUD_RELEASE_REPOSITORY = os.environ.get("ISMD5_RELEASE_REPOSITORY") or REPOSITORY
BASE_URL = f"https://{VPS_HOSTS[0]}/ismd5-installer"
FALLBACK_URLS = ()
RELEASE_FILES = (
    "statement.json", "publisher-public.pem", "publisher.sig", "release.zip",
    "image-receipt.json", "attestation.jsonl", "app-manifest.json", "installer-attestation.jsonl",
)
OFFLINE_TRUST_ROOT_SHA256 = "6494e21ea73fa7ee769f85f57d5a3e6a08725eae1e38c755fc3517c9e6bc0b66"
COSIGN_VERSION = "3.1.4"
COSIGN_MIRROR_PATH = f"tools/cosign-{COSIGN_VERSION}-linux-amd64"
COSIGN_SHA256 = "424e2c97d0b45fd7a6b608a87f090f35633f4c23ece5f092d48bba11aaf4bbfa"
SIGSTORE_PROFILE = "sigstore-public-v1"
BUILD_TYPE = "urn:ismd5:build:standalone:v1"
LEGACY_BUILD_TYPE = "https://quangit.pro/build/standalone/v1"
BUILD_SOURCES = (
    "standalone-installer/Dockerfile.release",
    "Dockerfile",
    "package.json",
    "package-lock.json",
    ".dockerignore",
)
# Populate only after independent approval of the publisher's DER SPKI digest.
# A key/pin supplied by latest.json is never a trust anchor.
TRUSTED_PUBLISHER_KEY_SHA256 = "d4e94f7f9171b5f7a90fcd4be8784ea4e49e8122963afaae2eaa588288b45448"
MAX_ZIP_BYTES = 128 * 1024 * 1024  # online installer tooling; images use registries
GH_VERSION = "2.103.3"
GH_ARCHIVE_SHA256 = "4c806978ffce1cec70853302a56d70ac6da4f19bae7adca4e1a8ab00633dd91d"
GH_BINARY_SHA256 = "b768184570b12536be4ac1528893f6340d1c6a7b40b56ad45bca9cd0e87ad34d"
COMMIT = re.compile(r"[a-f0-9]{40}")
SHA = re.compile(r"[a-f0-9]{64}")


class InstallError(Exception):
    pass


class SourceUnavailable(InstallError):
    pass


def distribution_hosts(selection):
    if selection == "auto":
        return (CLOUD_HOST, *VPS_HOSTS)
    return (selection,)


def issuer_profile(repository):
    # Called on the pinned-publisher-authenticated statement. Never infer the
    # issuer from latest.json, a redirect, or an unauthenticated bundle payload.
    if not isinstance(repository, str) or not REPO_SLUG.fullmatch(repository) or ".." in repository:
        raise InstallError("Unsupported signed release repository")
    return (
        f"https://github.com/{repository}/.github/workflows/standalone-image-release.yml@refs/heads/main",
        "ghcr.io/" + repository.lower() + "-standalone",
    )


@contextlib.contextmanager
def installation_lock(path=None):
    """Serialize the full session, including HTTPS and recovery, on this host."""
    if path is None:
        # Coordinate with earlier clients even while installing the new one.
        path = Path("/run/lock/quangit-standalone-session.lock") if (
            os.path.lexists("/srv/quangit-standalone") or os.path.lexists("/run/lock/quangit-standalone-session.lock")
        ) else Path("/run/lock/ismd5-standalone-session.lock")
    fd = None
    try:
        fd = os.open(path, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0), 0o600)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise InstallError("Installation lock has unsafe ownership or permissions")
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as error:
        if fd is not None:
            os.close(fd)
        raise InstallError("Installation is running or its private lock is unavailable") from error
    except Exception:
        if fd is not None:
            os.close(fd)
        raise
    try:
        yield
    finally:
        os.close(fd)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class HttpsRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urllib.parse.urlsplit(newurl)
        if target.scheme != "https" or not target.hostname or target.username or target.password:
            raise InstallError("Unsafe HTTPS verifier redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class ReleaseRedirect(HttpsRedirect):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urllib.parse.urlsplit(newurl)
        if target.hostname not in {
            "github.com", "release-assets.githubusercontent.com",
            "objects.githubusercontent.com", "github-releases.githubusercontent.com",
        } or target.port not in (None, 443):
            raise InstallError("Unexpected GitHub Release redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download_file(url, destination, limit, *, redirects=NoRedirect):
    opener = urllib.request.build_opener(redirects())
    try:
        with opener.open(url, timeout=30) as response:
            if response.status != 200:
                raise InstallError("Installer server did not return HTTP 200")
            declared = response.headers.get("Content-Length")
            size = 0
            with destination.open("xb") as output:
                destination.chmod(0o600)
                while chunk := response.read(64 * 1024):
                    size += len(chunk)
                    if size > limit:
                        raise InstallError("Installer download exceeds size limit")
                    output.write(chunk)
            if declared is not None and str(size) != declared:
                raise SourceUnavailable("Installer download ended before its declared size")
    except urllib.error.HTTPError as error:
        if error.code in (404, 408, 410, 429) or 500 <= error.code < 600:
            raise SourceUnavailable(f"Installer source returned HTTP {error.code}") from error
        raise InstallError(f"Installer source returned HTTP {error.code}") from error
    except urllib.error.URLError as error:
        if isinstance(error.reason, ssl.SSLError):
            raise InstallError("Installer source failed HTTPS verification") from error
        raise SourceUnavailable("Installer source could not be reached") from error
    except ssl.SSLError as error:
        raise InstallError("Installer source failed HTTPS verification") from error
    except (TimeoutError, ConnectionError, http.client.IncompleteRead) as error:
        raise SourceUnavailable("Installer download was interrupted") from error


def fetch(relative: str, destination: Path, limit: int) -> None:
    match = re.fullmatch(r"releases/([a-f0-9]{40})/([a-zA-Z.-]+)", relative)
    if relative != "latest.json" and (not match or match[2] not in RELEASE_FILES):
        raise InstallError("Invalid installer URL")
    sources = (BASE_URL, *FALLBACK_URLS)
    # Only exact release files may fall back to the previous directory.
    # Never bring back a retired channel through an old latest.json pointer.
    if match:
        sources += tuple(base.removesuffix("/ismd5-installer") + "/quangit-installer" for base in sources
                         if base.endswith("/ismd5-installer") and urllib.parse.urlsplit(base).hostname in VPS_HOSTS)
    for base in sources:
        try:
            with tempfile.TemporaryDirectory(prefix=".download-", dir=destination.parent) as work:
                staged = Path(work) / "file"
                if match and urllib.parse.urlsplit(base).hostname == CLOUD_HOST:
                    # A channel pointer may locate public assets on github.com.
                    # Only the independently signed statement can identify their issuer.
                    repository = CLOUD_RELEASE_REPOSITORY or os.environ.get("GITHUB_REPOSITORY", "")
                    pointer = destination.parent / "latest.json"
                    if not repository and pointer.is_file() and not pointer.is_symlink():
                        repository = load_json(pointer).get("repository")
                    if (not isinstance(repository, str) or not REPO_SLUG.fullmatch(repository)
                            or repository.split("/")[1] in (".", "..")):
                        raise SourceUnavailable("Release repository is not configured")
                    url = f"https://github.com/{repository}/releases/download/standalone-{match[1]}/{match[2]}"
                    download_file(url, staged, limit, redirects=ReleaseRedirect)
                else:
                    download_file(base + "/" + relative, staged, limit)
                if relative == "latest.json":
                    channel = load_json(staged)
                    if type(channel.get("schemaVersion")) is int and channel["schemaVersion"] == 1 and channel.get("status") == "unavailable":
                        raise SourceUnavailable("The installer source has no active release")
                os.link(staged, destination)
                return
        except SourceUnavailable:
            continue
    raise SourceUnavailable("Không có nguồn tải Standalone khả dụng cho bản phát hành yêu cầu.")


def sha(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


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


def provenance_verifier(directory: Path) -> str:
    # A pinned verifier supports a fresh host without installing a global gh
    # package or asking the user for access to the private source repository.
    binary = directory / "gh-verifier"
    if binary.exists() or binary.is_symlink():
        if binary.is_symlink() or not binary.is_file() or sha(binary) != GH_BINARY_SHA256:
            raise InstallError("Cached provenance verifier changed")
        return str(binary)
    url = (
        "https://github.com/cli/cli/releases/download/v"
        + GH_VERSION
        + "/gh_"
        + GH_VERSION
        + "_linux_amd64.tar.gz"
    )
    try:
        with urllib.request.build_opener(HttpsRedirect()).open(url, timeout=60) as response:
            if response.status != 200:
                raise InstallError("Provenance verifier download did not return HTTP 200")
            archive = response.read(32 * 1024 * 1024 + 1)
        if len(archive) > 32 * 1024 * 1024 or hashlib.sha256(archive).hexdigest() != GH_ARCHIVE_SHA256:
            raise InstallError("GitHub provenance verifier checksum mismatch")
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as source:
            member = source.getmember("gh_" + GH_VERSION + "_linux_amd64/bin/gh")
            if not member.isfile() or not 0 < member.size < 64 * 1024 * 1024:
                raise InstallError("Unexpected provenance verifier archive")
            data = source.extractfile(member).read()
        if hashlib.sha256(data).hexdigest() != GH_BINARY_SHA256:
            raise InstallError("Provenance verifier binary checksum mismatch")
        with binary.open("xb") as output:
            output.write(data)
        binary.chmod(0o700)
        return str(binary)
    except (OSError, KeyError, tarfile.TarError) as exc:
        raise InstallError("Cannot obtain the checksum-pinned provenance verifier") from exc


def cosign_verifier(directory: Path) -> str:
    binary = directory / "cosign-verifier"
    if binary.exists() or binary.is_symlink():
        if binary.is_symlink() or not binary.is_file() or sha(binary) != COSIGN_SHA256:
            raise InstallError("Cached Sigstore verifier changed")
        return str(binary)
    upstream = f"https://github.com/sigstore/cosign/releases/download/v{COSIGN_VERSION}/cosign-linux-amd64"
    mirrors = [base + "/" + COSIGN_MIRROR_PATH for base in (BASE_URL, *FALLBACK_URLS)
               if urllib.parse.urlsplit(base).hostname in VPS_HOSTS]
    if urllib.parse.urlsplit(BASE_URL).hostname not in VPS_HOSTS:
        urls = [upstream, *mirrors]
    else:
        urls = [*mirrors, upstream]
    with tempfile.TemporaryDirectory(prefix=".cosign-", dir=directory) as work:
        for url in urls:
            staged = Path(work) / "cosign"
            try:
                redirects = ReleaseRedirect if url == upstream else NoRedirect
                download_file(url, staged, 192 * 1024 * 1024, redirects=redirects)
            except SourceUnavailable:
                staged.unlink(missing_ok=True)
                continue
            if sha(staged) != COSIGN_SHA256:
                raise InstallError("Sigstore verifier checksum mismatch")
            staged.chmod(0o700)
            os.link(staged, binary)
            return str(binary)
    raise SourceUnavailable("Cannot obtain the checksum-pinned Sigstore verifier")


def verify_sigstore_artifact(
    verifier, artifact, bundle, commit, kind, source_checksums, *, repository=REPOSITORY, repository_id=None, trusted_root=None
):
    signer, _ = issuer_profile(repository)
    if not COMMIT.fullmatch(commit) or sha(Path(verifier)) != COSIGN_SHA256:
        raise InstallError("Unexpected source or Sigstore verifier")
    if (
        not isinstance(source_checksums, dict)
        or set(source_checksums) != set(BUILD_SOURCES)
        or any(not isinstance(v, str) or not SHA.fullmatch(v) for v in source_checksums.values())
    ):
        raise InstallError("Missing exact build source checksums")
    argv = [
        verifier,
        "verify-blob-attestation",
        "--bundle",
        str(bundle),
        "--certificate-identity",
        signer,
        "--certificate-oidc-issuer",
        "https://token.actions.githubusercontent.com",
        "--certificate-github-workflow-repository",
        repository,
        "--certificate-github-workflow-sha",
        commit,
        "--certificate-github-workflow-ref",
        "refs/heads/main",
        "--certificate-github-workflow-trigger",
        "workflow_dispatch",
        "--type",
        "slsaprovenance1",
        str(artifact),
    ]
    if trusted_root is not None:
        argv[2:2] = ["--trusted-root", str(trusted_root)]
    try:
        subprocess.run(argv, capture_output=True, check=True, timeout=120)
        proof = load_json(Path(bundle))
        payload = json.loads(base64.b64decode(proof["dsseEnvelope"]["payload"], validate=True))
        predicate = payload["predicate"]
        definition = predicate["buildDefinition"]
        # The publisher statement is authoritative. For archived v2 bundles
        # the verified Sigstore predicate was the only record of this ID.
        if repository_id is None:
            repository_id = REPOSITORY_ID or definition["externalParameters"]["repositoryId"]
        if not isinstance(repository_id, str) or not REPO_ID.fullmatch(repository_id):
            raise InstallError("Missing verified release repository ID")
        expected = {
            "repository": repository,
            "repositoryId": repository_id,
            "commit": commit,
            "workflow": signer,
            "artifactKind": kind,
            "runnerEnvironment": "github-hosted",
            "sourceChecksums": source_checksums,
        }
        subjects = payload.get("subject")
        # cosign 3.1.4 emits the standard v0.1 in-toto envelope even for a
        # SLSA v1 predicate. Envelope version does not change the signed claims.
        checks = {
            "statement-type": payload.get("_type")
            in {"https://in-toto.io/Statement/v0.1", "https://in-toto.io/Statement/v1"},
            "predicate-type": payload.get("predicateType") == "https://slsa.dev/provenance/v1",
            "subject-digest": isinstance(subjects, list)
            and len(subjects) == 1
            and subjects[0].get("digest") == {"sha256": sha(Path(artifact))},
            "build-type": definition.get("buildType") in (BUILD_TYPE, LEGACY_BUILD_TYPE),
            "build-inputs": definition.get("externalParameters") == expected,
            "builder-identity": predicate.get("runDetails", {}).get("builder", {}).get("id") == signer,
            "transparency-entry": bool(proof.get("verificationMaterial", {}).get("tlogEntries")),
        }
        failed = [name for name, valid in checks.items() if not valid]
        if failed:
            raise InstallError("Sigstore provenance differs from the approved build: " + ",".join(failed))
        return repository_id
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as error:
        raise InstallError("Sigstore provenance failed before executing installer payload") from error


def verify_portable_provenance(statement: dict, directory: Path, *, verifier=None, trusted_root=None) -> None:
    repository = statement.get("repository")
    _, image_name = issuer_profile(repository)
    image = statement.get("registryImages", {}).get("app", "")
    repository_id = statement.get("repositoryId")
    if "repositoryId" in statement:
        if not isinstance(repository_id, str) or not REPO_ID.fullmatch(repository_id):
            raise InstallError("Invalid signed release repository ID")
    else:
        # Older publisher-signed statements used an owner-scoped package.
        original = "ghcr.io/" + repository.split("/", 1)[0].lower() + "/quangit-standalone"
        if image.startswith(original + "@"):
            image_name = original
    if (
        not re.fullmatch(re.escape(image_name) + r"@sha256:[a-f0-9]{64}", image)
        or sha(directory / "app-manifest.json") != image.rsplit(":", 1)[1]
    ):
        raise InstallError("Provenance manifest differs from the approved app digest")
    profile = statement.get("provenanceProfile")
    if "provenanceProfile" in statement and profile != SIGSTORE_PROFILE:
        raise InstallError("Unsupported signed provenance profile")
    if profile == SIGSTORE_PROFILE:
        if not isinstance(statement.get("sourceChecksums"), dict):
            raise InstallError("Missing signed build source checksums")
        verifier = verifier or cosign_verifier(directory)
        for artifact, bundle, kind in (
            ("app-manifest.json", "attestation.jsonl", "app-manifest"),
            ("release.zip", "installer-attestation.jsonl", "installer-zip"),
        ):
            repository_id = verify_sigstore_artifact(
                verifier,
                directory / artifact,
                directory / bundle,
                statement["commit"],
                kind,
                statement["sourceChecksums"],
                repository=repository, repository_id=repository_id,
                **({"trusted_root": trusted_root} if trusted_root is not None else {}),
            )
        return
    if trusted_root is not None:
        raise InstallError("Offline bundles require Sigstore public provenance")
    verifier = provenance_verifier(directory)
    for artifact, bundle in (
        ("app-manifest.json", "attestation.jsonl"),
        ("release.zip", "installer-attestation.jsonl"),
    ):
        argv = [
            verifier,
            "attestation",
            "verify",
            str(directory / artifact),
            "--bundle",
            str(directory / bundle),
            "--repo",
            repository,
            "--signer-workflow",
            f"{repository}/.github/workflows/standalone-image-release.yml",
            "--source-digest",
            statement["commit"],
            "--source-ref",
            "refs/heads/main",
            "--no-public-good",
            "--deny-self-hosted-runners",
            "--format",
            "json",
        ]
        try:
            result = subprocess.run(argv, capture_output=True, check=True, timeout=120)
            verified = json.loads(result.stdout)
            if not isinstance(verified, list) or not verified:
                raise InstallError("No verified GitHub provenance returned")
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            raise InstallError(
                "GitHub provenance verification failed before executing installer payload"
            ) from exc


def candidate_authorization(marker=None) -> None:
    if marker is None:
        namespace = "quangit" if os.path.lexists("/srv/quangit-standalone") else "ismd5"
        marker = Path("/etc") / namespace / "standalone-lab.marker"
    expected = "QUANGIT_STANDALONE_LAB_ONLY=1\n" if marker.parent.name == "quangit" else "ISMD5_STANDALONE_LAB_ONLY=1\n"
    try:
        info = marker.lstat()
        if (
            os.geteuid() != 0
            or not stat.S_ISREG(info.st_mode)
            or info.st_uid != 0
            or info.st_mode & 0o077
            or marker.read_text() != expected
        ):
            raise InstallError("Candidate installation requires the existing private root-owned lab marker")
    except OSError as exc:
        raise InstallError("Candidate installation requires prior local lab authorization") from exc


def verify_publisher_signature(directory, document, signature):
    public_der = openssl("pkey", "-pubin", "-in", str(directory / "publisher-public.pem"), "-outform", "DER")
    # DER prefix encodes Ed25519 SPKI, not an arbitrary OpenSSL key algorithm.
    if (
        len(public_der) != 44
        or public_der[:12].hex() != "302a300506032b6570032100"
        or hashlib.sha256(public_der).hexdigest() != TRUSTED_PUBLISHER_KEY_SHA256
    ):
        raise InstallError("Publisher key differs from independently approved Ed25519 pin")
    if (directory / signature).stat().st_size != 64:
        raise InstallError("Invalid Ed25519 signature length")
    openssl(
        "pkeyutl",
        "-verify",
        "-pubin",
        "-inkey",
        str(directory / "publisher-public.pem"),
        "-rawin",
        "-in",
        str(directory / document),
        "-sigfile",
        str(directory / signature),
    )


def offline_member_limit(name):
    if name in RELEASE_FILES:
        return MAX_ZIP_BYTES if name == "release.zip" else 4 * 1024 * 1024
    if name == "cosign-verifier":
        return 192 * 1024 * 1024
    if name in {"install.sh", "client.py", "trusted-root.json"}:
        return 1024 * 1024
    if re.fullmatch(r"oci/(?:app|mongodb|redis)/blobs/sha256/[a-f0-9]{64}", name):
        return 12 * 1024**3
    if re.fullmatch(r"packages/[A-Za-z0-9_.+%-]+\.deb", name):
        return 512 * 1024 * 1024
    raise InstallError("Unknown entry in offline bundle")


def join_offline_parts(folder, output):
    if folder.is_symlink():
        raise InstallError("Offline parts directory must be a real directory")
    for name, limit in (("publisher-public.pem", 16384), ("split-manifest.json", 65536), ("split.sig", 64)):
        source = folder / name
        if source.is_symlink() or not source.is_file() or not 0 < source.stat().st_size <= limit:
            raise InstallError("Missing or invalid offline parts metadata")
        with source.open("rb") as stream:
            data = stream.read(limit + 1)
        if not 0 < len(data) <= limit:
            raise InstallError("Offline parts metadata changed while reading")
        (output.parent / name).write_bytes(data)
    verify_publisher_signature(output.parent, "split-manifest.json", "split.sig")
    manifest = load_json(output.parent / "split-manifest.json")
    parts = manifest.get("parts")
    limit = 2 * 1024**3
    if manifest.get("schemaVersion") != 1 or not isinstance(parts, list) or not 1 <= len(parts) <= 64:
        raise InstallError("Invalid signed offline parts inventory")
    combined = hashlib.sha256()
    total = 0
    with output.open("xb") as target:
        for number, part in enumerate(parts, 1):
            if not isinstance(part, dict) or part.get("name") != f"part-{number:03d}" or (
                type(part.get("bytes")) is not int or not 0 < part["bytes"] < limit
            ):
                raise InstallError("Invalid signed offline part descriptor")
            source = folder / part["name"]
            if source.is_symlink() or not source.is_file() or source.stat().st_size != part["bytes"]:
                raise InstallError("Offline part is missing or has the wrong size")
            digest = hashlib.sha256()
            count = 0
            with source.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    count += len(chunk)
                    total += len(chunk)
                    if count > part["bytes"] or total > 39 * 1024**3:
                        raise InstallError("Offline part exceeds its signed size")
                    combined.update(chunk)
                    digest.update(chunk)
                    target.write(chunk)
            if count != part["bytes"] or digest.hexdigest() != part.get("sha256"):
                raise InstallError("Offline part checksum mismatch")
    if total != manifest.get("bytes") or combined.hexdigest() != manifest.get("sha256"):
        raise InstallError("Reassembled offline ZIP differs from the signed inventory")


def extract_offline_bundle(bundle, directory, *, release_only=False):
    if bundle.is_dir():
        with tempfile.TemporaryDirectory(prefix=".offline-parts-", dir=directory) as temp:
            archive = Path(temp) / "offline.zip"
            join_offline_parts(bundle, archive)
            return extract_offline_bundle(archive, directory, release_only=release_only)
    if not bundle.is_file() or bundle.is_symlink():
        raise InstallError("Supply a regular offline bundle file")
    with zipfile.ZipFile(bundle) as archive:
        members = archive.infolist()
        records = {member.filename: member for member in members}
        if len(members) != len(records) or len(records) > 2200:
            raise InstallError("Invalid offline ZIP inventory")

        def copy(name, limit):
            item = records.get(name)
            if item is None or not 0 < item.file_size <= limit or item.compress_type not in (
                zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED
            ) or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG):
                raise InstallError("Missing or invalid file in offline ZIP")
            target = directory / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(item) as source, target.open("xb") as output:
                shutil.copyfileobj(source, output, 1024 * 1024)
            return target

        for name, limit in (("offline-manifest.json", 2 * 1024**2), ("offline.sig", 64), ("publisher-public.pem", 16384)):
            copy(name, limit)
        verify_publisher_signature(directory, "offline-manifest.json", "offline.sig")
        manifest = load_json(directory / "offline-manifest.json")
        if manifest.get("schemaVersion") != 1 or manifest.get("profile") != "ubuntu-24.04-amd64":
            raise InstallError("Unsupported offline bundle profile")
        commit = manifest.get("commit")
        contents = manifest.get("files")
        if (
            not isinstance(commit, str) or not COMMIT.fullmatch(commit)
            or not isinstance(contents, dict)
            or set(records) != set(contents) | {"offline-manifest.json", "offline.sig"}
            or not {*RELEASE_FILES, "cosign-verifier", "trusted-root.json"} <= set(contents)
            or sum(member.file_size for member in members) > 38 * 1024**3
        ):
            raise InstallError("Offline files do not match the signed inventory")
        for name, digest in contents.items():
            if not isinstance(digest, str) or not SHA.fullmatch(digest):
                raise InstallError("Invalid offline inventory digest")
            # publisher-public.pem has already been extracted for pin checking.
            limit = offline_member_limit(name)
            if records[name].file_size > limit:
                raise InstallError("Offline inventory file exceeds its size limit")
            if release_only and name not in (*RELEASE_FILES, "cosign-verifier", "trusted-root.json"):
                continue
            path = directory / name if name == "publisher-public.pem" else copy(name, limit)
            if sha(path) != digest:
                raise InstallError("Offline bundle file differs from the signed inventory")
        root = directory / "trusted-root.json"
        if sha(root) != OFFLINE_TRUST_ROOT_SHA256:
            raise InstallError("Offline Sigstore trust root differs from the pinned public root")
        verifier = directory / "cosign-verifier"
        if sha(verifier) != COSIGN_SHA256:
            raise InstallError("Offline Sigstore verifier differs from the approved binary")
        verifier.chmod(0o700)
        return commit


def verified_release(directory: Path, candidate_commit=None, *, expected_commit=None, offline=False) -> tuple[dict, Path]:
    if candidate_commit is None:
        fetch("latest.json", directory / "latest.json", 8192)
        channel = load_json(directory / "latest.json")
        if type(channel.get("schemaVersion")) is not int or channel["schemaVersion"] != 1:
            raise InstallError("Unsupported installer channel")
        if channel.get("status") != "ready":
            raise InstallError("Chưa có bản cài được ký và phê duyệt. Máy chủ của bạn chưa bị thay đổi.")
        commit = channel.get("commit", "")
    else:
        # Explicit operator QA before public activation, never an unsigned or
        # unproven payload. main() first requires existing local lab authority.
        commit = candidate_commit
    if not SHA.fullmatch(TRUSTED_PUBLISHER_KEY_SHA256):
        raise InstallError("Chưa cấu hình khóa publisher được phê duyệt; dừng trước khi cài đặt.")
    if not isinstance(commit, str) or not COMMIT.fullmatch(commit):
        raise InstallError("Installer channel requires an exact release commit")
    if expected_commit is not None and commit != expected_commit:
        raise InstallError("Release commit differs from the independently approved SHA")
    prefix = "releases/" + commit + "/"

    def resource(name, limit):
        if offline:
            if not 0 < (directory / name).stat().st_size <= limit:
                raise InstallError("Offline release file exceeds its normal limit")
        else:
            fetch(prefix + name, directory / name, limit)

    for name, limit in (("statement.json", 65536), ("publisher-public.pem", 16384), ("publisher.sig", 64)):
        resource(name, limit)
    verify_publisher_signature(directory, "statement.json", "publisher.sig")
    statement = load_json(directory / "statement.json")
    if (
        statement.get("schemaVersion") != 2
        or statement.get("kind") not in {"ismd5-standalone-publisher-v2", "quangit-standalone-publisher-v2"}
        or not isinstance(statement.get("repository"), str) or not REPO_SLUG.fullmatch(statement["repository"])
        or statement.get("commit") != commit
    ):
        raise InstallError("Signed statement does not match the requested release")
    for name, field, limit in (
        ("release.zip", "zipSha256", MAX_ZIP_BYTES),
        ("image-receipt.json", "imageReceiptSha256", 65536),
    ):
        expected = statement.get(field, "")
        if not isinstance(expected, str) or not SHA.fullmatch(expected):
            raise InstallError("Signed release checksum missing")
        resource(name, limit)
        if sha(directory / name) != expected:
            raise InstallError("Signed release checksum mismatch; no payload was executed")
    evidence = {
        "attestation.jsonl": "attestationBundleSha256",
        "app-manifest.json": "appManifestSha256",
        "installer-attestation.jsonl": "installerAttestationBundleSha256",
    }
    if not all(field in statement for field in evidence.values()):
        raise InstallError("Public installer requires portable GitHub provenance for both image and ZIP")
    for name, field in evidence.items():
        expected = statement.get(field, "")
        if not isinstance(expected, str) or not SHA.fullmatch(expected):
            raise InstallError("Incomplete signed offline provenance evidence")
        resource(name, 4 * 1024 * 1024)
        if sha(directory / name) != expected:
            raise InstallError("Offline provenance evidence checksum mismatch")
    if offline:
        verify_portable_provenance(statement, directory, trusted_root=directory / "trusted-root.json")
    else:
        verify_portable_provenance(statement, directory)
    # No downloaded Python is imported before publisher signature + ZIP hash.
    code = directory / "verified-code"
    code.mkdir(mode=0o700)
    with zipfile.ZipFile(directory / "release.zip") as archive:
        members = archive.infolist()
        if (
            len(members) > 1001
            or len({i.filename for i in members}) != len(members)
            or sum(i.file_size for i in members) > MAX_ZIP_BYTES
        ):
            raise InstallError("Invalid online installer ZIP inventory")
        for item in members:
            parts = item.filename.split("/")
            if (
                any(part in ("", ".", "..") for part in parts)
                or "\\" in item.filename
                or stat.S_ISLNK(item.external_attr >> 16)
                or (
                    item.filename != "manifest.json"
                    and not item.filename.startswith("payload/standalone-installer/")
                )
            ):
                raise InstallError("Unsafe installer ZIP entry")
        archive.extractall(code)
    return statement, code / "payload/standalone-installer"


def full_services_review(preview: dict, app_image: str) -> dict:
    return {
        **preview,
        "profile": "full-services",
        "phase": "full-services-review-no-apply",
        "components": {
            "nginx": {"placement": "host", "plan": "install-or-reuse-system-nginx", "tls": "certbot-webroot"},
            "composeBase": ["app", "mongodb", "mongo-init", "redis"],
            "vpsManager": {
                "enabled": False,
                "image": app_image,
                "command": ["node", "scripts/vps-fleet-worker.js"],
                "healthcheck": ["CMD", "node", "scripts/vps-worker-health.js"],
                "startAfter": ["mongo-init-completed", "redis-healthy", "app-ready-exact-sha"],
                "publishedPorts": [],
            },
            "fleet": {"primary": False, "enrollmentEnabled": False, "productionControllerAllowed": False},
            "updates": {"plannedSource": "signed-standalone-release", "productionSshBridge": False},
        },
        "pending": ["lab-host-mutation-approval", "private-lab-controller-and-enrollment",
                    "owned-updater-and-rollback", "isolated-runtime-acceptance"],
    }


@contextlib.contextmanager
def payload_repository(repository: str, repository_id=None):
    # Older signed ZIPs read GITHUB_REPOSITORY at import time. Use the already
    # authenticated issuer for their checks, then restore the host environment.
    issuer_profile(repository)
    previous = os.environ.get("GITHUB_REPOSITORY")
    previous_id = os.environ.get("GITHUB_REPOSITORY_ID")
    if repository_id is not None:
        if not isinstance(repository_id, str) or not REPO_ID.fullmatch(repository_id):
            raise InstallError("Invalid signed release repository ID")
        os.environ["GITHUB_REPOSITORY_ID"] = repository_id
    os.environ["GITHUB_REPOSITORY"] = repository
    try:
        yield
    finally:
        if previous_id is None:
            os.environ.pop("GITHUB_REPOSITORY_ID", None)
        else:
            os.environ["GITHUB_REPOSITORY_ID"] = previous_id
        if previous is None:
            os.environ.pop("GITHUB_REPOSITORY", None)
        else:
            os.environ["GITHUB_REPOSITORY"] = previous


def verify_payload(statement: dict, modules: Path, archive: Path, *, offline=False):
    # These modules are authenticated by the independently pinned signature and
    # ZIP hash above. Existing transport/preflight/apply gates remain unchanged.
    sys.path.insert(0, str(modules))
    distribution = importlib.import_module("distribution")
    publisher = importlib.import_module("release_publisher")
    auditor = importlib.import_module("publication_audit")
    manifest = distribution.verify_bundle(archive)
    with zipfile.ZipFile(archive) as bundle:
        manifest_sha = hashlib.sha256(bundle.read("manifest.json")).hexdigest()
    if (
        manifest["commit"] != statement["commit"]
        or manifest["registryImages"] != auditor.validate_images(statement, statement["commit"])
        or manifest_sha != statement.get("zipManifestSha256")
    ):
        raise InstallError("Signed statement and release manifest disagree")
    receipt = load_json(archive.parent / "image-receipt.json")
    if receipt.get("provenanceProfile") != statement.get("provenanceProfile"):
        raise InstallError("Signed statement and receipt provenance profiles disagree")
    publisher.validated_receipt(
        receipt,
        statement["commit"],
        statement["registryImages"],
        statement["sourceChecksums"],
    )
    if offline:
        return distribution, manifest
    if "attestationBundleSha256" in statement:
        verifier = (
            cosign_verifier(archive.parent)
            if statement.get("provenanceProfile") == SIGSTORE_PROFILE
            else provenance_verifier(archive.parent)
        )
        publisher.verify_oci(statement, evidence=archive.parent, gh_binary=verifier)
    else:
        # Retain old operator-only bundles; public releases use portable
        # GitHub-signed evidence and never require a private-repository login.
        publisher.verify_oci(statement)
    return distribution, manifest


def check_update(manifest: dict, domain: str) -> dict:
    """Report the verified channel release against this host's healthy installation."""
    engine = importlib.import_module("apply_engine")
    recovery = importlib.import_module("install_recovery")
    root, _, _, fixture = engine.lab_paths()
    if fixture or os.geteuid() != 0:
        raise InstallError("Checking an installed Standalone project requires root")
    owner, checkpoint, plan = recovery.identity(root, domain)
    installed = plan["release"]
    port = int(plan["appBinding"].rsplit(":", 1)[1])
    if checkpoint["state"] != "ready-local" or not engine.ready(port, owner["commit"]):
        raise InstallError("The installed Standalone release did not pass readiness")
    return {
        "status": "up-to-date" if owner["commit"] == manifest["commit"] else "update-available",
        "installed": {"version": installed["version"], "commit": owner["commit"]},
        "available": {"version": manifest["version"], "commit": manifest["commit"]},
        "changesApplied": False,
    }


def execute(statement: dict, modules: Path, archive: Path, args) -> dict:
    with payload_repository(statement["repository"], statement.get("repositoryId")):
        local = getattr(args, "offline_bundle", None)
        if local:
            if not (modules / "offline_bundle.py").is_file():
                raise InstallError("This signed release does not include offline installation support")
            distribution, manifest = verify_payload(statement, modules, archive, offline=True)
            offline = importlib.import_module("offline_bundle").OfflineInstall(archive.parent, manifest, args)
        else:
            distribution, manifest = verify_payload(statement, modules, archive)
            offline = None
        if getattr(args, "offline_update", False):
            updater = importlib.import_module("install_update")

            def offline_previous(commit):
                with tempfile.TemporaryDirectory(prefix="standalone-prior-offline-") as temp:
                    prior = Path(temp)
                    actual = extract_offline_bundle(args.previous_bundle, prior, release_only=True)
                    if actual != commit:
                        raise InstallError("Previous bundle differs from the installed commit")
                    previous, _ = verified_release(prior, actual, offline=True)
                    return previous, distribution.verify_bundle(prior / "release.zip")

            if not sys.stdin.isatty() or input("Bạn xác nhận cập nhật offline? [y/n]: ").strip().lower() != "y":
                raise InstallError("Offline update cancelled before applying the release")
            try:
                return updater.update(statement, manifest, args.domain, distribution.OFFLINE_REGISTRY,
                                      offline_previous, offline=offline)
            except updater.UpdateError as error:
                raise InstallError(str(error)) from error
        if getattr(args, "check_update", False):
            return check_update(manifest, args.domain)
        if getattr(args, "enroll_updates", False) or getattr(args, "update", False):
            if not (modules / "install_update.py").is_file():
                raise InstallError("This signed release predates automatic updates")
            updater = importlib.import_module("install_update")
            try:
                if args.enroll_updates:
                    return updater.enroll(args.domain, args.distribution_host, Path(__file__))

                def prior_release(commit):
                    with tempfile.TemporaryDirectory(prefix="standalone-previous-release-") as temp:
                        original, _ = verified_release(Path(temp), commit)
                        return original, distribution.verify_bundle(Path(temp) / "release.zip")

                return updater.update(statement, manifest, args.domain, args.distribution_host, prior_release)
            except updater.UpdateError as error:
                raise InstallError(str(error)) from error
    if args.check:
        return {
            "status": "signed-release-verified",
            "commit": statement["commit"],
            "zipSha256": statement["zipSha256"],
            "runtimeImages": distribution.runtime_images(manifest["registryImages"], manifest.get("registryMirrors", {})),
            **({"transport": "offline", "offlineImageCount": len(offline.graphs)} if offline else {}),
            "changesApplied": False,
        }
    if not args.domain:
        if not sys.stdin.isatty():
            raise InstallError("Supply --domain app.example.com")
        args.domain = input("Tên miền ứng dụng (ví dụ app.example.com): ").strip()
    if (
        not args.check
        and not args.dry_run
        and (not args.experimental_lab or getattr(args, "candidate_commit", None))
    ):
        if not sys.stdin.isatty():
            raise InstallError("Open an interactive terminal to confirm installation")
        session = importlib.import_module("install_session")
        engine = importlib.import_module("apply_engine")
        root = engine.lab_paths()[0]
        if root.exists() or root.is_symlink():
            recovery = importlib.import_module("install_recovery")
            owner, _, _ = recovery.identity(root, args.domain)
            # Authenticate the ORIGINAL release independently; a newer channel
            # must not silently upgrade or replace a failed installation's DB.
            if offline is not None:
                if owner["commit"] != statement["commit"]:
                    raise InstallError("Offline recovery requires the original signed bundle")
                return recovery.resume(statement, manifest, args.domain, offline=offline)
            with tempfile.TemporaryDirectory(prefix="standalone-original-release-") as temp:
                previous, _ = verified_release(Path(temp), owner["commit"])
                original_manifest = distribution.verify_bundle(Path(temp) / "release.zip")
                return recovery.resume(previous, original_manifest, args.domain)
        if offline is not None:
            result = session.install(statement, archive, args.domain,
                                     distribution_host=distribution.OFFLINE_REGISTRY, offline=offline)
        elif (modules / "offline_bundle.py").is_file():
            result = session.install(statement, archive, args.domain, distribution_host=args.distribution_host)
        else:
            result = session.install(statement, archive, args.domain)
        return {**result, "zipSha256": statement["zipSha256"], "appImage": statement["registryImages"]["app"]}
    workflow = importlib.import_module("workflow")
    with tempfile.TemporaryDirectory(prefix="ismd5-install-") as temp:
        parent = Path(temp)
        options = argparse.Namespace(
            source="offline",
            domain=args.domain,
            commit=statement["commit"],
            bundle=archive,
            sha256=statement["zipSha256"],
            url=None,
            repo=None,
            prepare=False,
            workspace=None,
        )
        preview = workflow.build_workflow(options)
        if args.dry_run:
            if getattr(args, "profile", "standalone") == "full-services":
                images = distribution.runtime_images(manifest["registryImages"], manifest.get("registryMirrors", {}))
                return full_services_review(preview, images["app"])
            return preview
        if not args.experimental_lab:
            raise InstallError(
                "Bản cài hiện chỉ hỗ trợ lab: dùng --experimental-lab; production chưa được chứng nhận."
            )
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
        if input("Bạn xác nhận cài đặt? [y/n]: ").strip().lower() != "y":
            raise InstallError("Installation cancelled; no containers started")
        options.prepare = True
        options.workspace = parent / "workspace"
        workflow.build_workflow(options)
        return apply_engine.apply(
            argparse.Namespace(
                domain=args.domain,
                commit=statement["commit"],
                stage=options.workspace / "release",
                prepared=options.workspace / "config",
                experimental_lab=True,
                confirm=confirmation,
            )
        )


def main(argv=None) -> int:
    global BASE_URL, FALLBACK_URLS
    parser = argparse.ArgumentParser(description="Application HTTPS installer — verified release required")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--check", action="store_true", help="Verify release only, no installation")
    action.add_argument("--check-update", action="store_true", help="Compare the verified channel with an existing installation")
    action.add_argument("--enroll-updates", action="store_true", help="Enable automatic app updates for the installed domain")
    action.add_argument("--update", action="store_true", help="Apply the signed channel update to an enrolled installation")
    action.add_argument("--dry-run", action="store_true", help="Verify release and preview host plan")
    action.add_argument("--offline-update", action="store_true", help="Apply a signed offline successor bundle")
    parser.add_argument("--profile", choices=("standalone", "full-services"), default="standalone",
                        help="Installation profile; full-services is a review-only preview")
    parser.add_argument("--expected-commit", metavar="SHA",
                        help="Independently approved 40-character release SHA for a read-only action")
    parser.add_argument("--domain")
    parser.add_argument("--offline-bundle", type=Path)
    parser.add_argument("--previous-bundle", type=Path)
    parser.add_argument("--tls-certificate", type=Path)
    parser.add_argument("--tls-key", type=Path)
    parser.add_argument("--tls-ca", type=Path)
    parser.add_argument(
        "--distribution-host",
        choices=(*HOSTS, "auto"),
        default=VPS_HOSTS[0],
        help="Approved HTTPS installer distribution endpoint",
    )
    parser.add_argument(
        "--candidate-commit", help="Operator QA of an exact signed main release before channel activation"
    )
    parser.add_argument("--json", action="store_true", help="Emit the result receipt as JSON")
    parser.add_argument(
        "--experimental-lab", action="store_true", help="Operator-only local apply without HTTPS/admin setup"
    )
    args = parser.parse_args(argv)
    BASE_URL, *fallbacks = (f"https://{host}/ismd5-installer" for host in distribution_hosts(args.distribution_host))
    FALLBACK_URLS = tuple(fallbacks)
    read_only = args.check or args.check_update or args.dry_run
    if args.expected_commit is not None and (not COMMIT.fullmatch(args.expected_commit) or not read_only):
        parser.error("--expected-commit requires a 40-character SHA and a read-only action")
    if (args.check_update or args.enroll_updates or args.update) and (
        not args.domain or args.candidate_commit or args.experimental_lab
    ):
        parser.error("Update actions require --domain and the active public channel")
    if args.profile == "full-services" and not (args.dry_run and args.domain and args.expected_commit):
        parser.error("--profile full-services requires --dry-run, --domain and --expected-commit")
    if args.candidate_commit and (not COMMIT.fullmatch(args.candidate_commit) or not args.experimental_lab):
        parser.error("Candidate QA requires --experimental-lab and an exact 40-character commit")
    tls = (args.tls_certificate, args.tls_key, args.tls_ca)
    if args.offline_update and not (args.offline_bundle and args.previous_bundle and args.domain):
        parser.error("--offline-update requires --offline-bundle, --previous-bundle and --domain")
    if args.previous_bundle and not args.offline_update:
        parser.error("--previous-bundle requires --offline-update")
    if args.offline_bundle:
        if args.candidate_commit or args.experimental_lab or args.check_update or args.update or args.enroll_updates:
            parser.error("Offline bundle supports a fresh installation, recovery, --check and --dry-run")
        if not read_only and not args.offline_update and not (args.tls_certificate and args.tls_key):
            parser.error("Offline installation requires a supplied certificate and key")
        if args.offline_update and any(tls):
            parser.error("Offline update reuses the installed HTTPS configuration")
    elif any(tls):
        parser.error("--tls-certificate, --tls-key and --tls-ca require --offline-bundle")
    os.umask(0o077)
    try:
        if args.candidate_commit:
            candidate_authorization()
        with tempfile.TemporaryDirectory(prefix="ismd5-bootstrap-") as temp:
            directory = Path(temp)
            if args.offline_bundle:
                commit = extract_offline_bundle(args.offline_bundle, directory)
                if args.expected_commit and args.expected_commit != commit:
                    raise InstallError("Offline bundle differs from the independently approved commit")
                statement, modules = verified_release(directory, commit, offline=True)
            else:
                statement, modules = verified_release(directory, args.candidate_commit, expected_commit=args.expected_commit)
            lock = (
                installation_lock()
                if os.geteuid() == 0 and not read_only
                else contextlib.nullcontext()
            )
            with lock:
                result = execute(statement, modules, directory / "release.zip", args)
            if result.get("status") == "ready-https" and not args.json:
                print("Cài đặt hoàn tất: " + result["url"])
                if result.get("setupUrl"):
                    print("Thiết lập ứng dụng: " + result["setupUrl"])
            elif args.json or args.profile == "full-services":
                print(json.dumps(result, sort_keys=True))
            elif args.check_update:
                installed, available = result["installed"], result["available"]
                print("Đang chạy: " + installed["version"] + " (" + installed["commit"] + ")")
                print("Bản phát hành: " + available["version"] + " (" + available["commit"] + ")")
            else:
                print("Kết quả: " + str(result.get("status", "verified")))
        return 0
    except Exception as exc:
        # Never echo subprocess logs, registry credentials or raw server bodies.
        safe = isinstance(exc, InstallError) or type(exc).__name__ in {
            "SessionError",
            "DeployPlanError",
            "ProvisionError",
            "ApplyError",
            "PublisherError",
        }
        message = (
            str(exc) if safe else "Xác minh/cài đặt thất bại; kiểm tra gate và dependency của installer."
        )
        print("ERROR: " + message, file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
