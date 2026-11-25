"""Phase 12: non-publishing, read-only public release preflight.
A signed local release is only a prerequisite; an actual public release requires
separate owner authorization, upstream provenance, acceptance and rollout gates.
This module only reads the sealed release, registry and GitHub attestations.
No mode creates a GitHub release, modifies VPS, or calls docker pull/up.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import release_publisher as publisher

SHA40 = re.compile(r"^[0-9a-f]{40}$")
SHA64 = re.compile(r"^[0-9a-f]{64}$")
PINNED = re.compile(r"^[a-z0-9][a-z0-9._/-]+@sha256:([0-9a-f]{64})$")
IMAGES = ("app", "mongodb", "redis")
REPO = os.environ.get("GITHUB_REPOSITORY", "isbase64/myapp")
APP_REPO = "ghcr.io/" + REPO.split("/", 1)[0] + "/quangit-standalone"
APPROVED = {"app": APP_REPO, "mongodb": "docker.io/library/mongo", "redis": "docker.io/library/redis"}
MAX_OUTPUT = 128 * 1024

class PublicationAuditError(Exception):
    pass

def safe_json_bytes(payload: bytes) -> dict:
    if len(payload) > MAX_OUTPUT:
        raise PublicationAuditError("Verifier output exceeds size limit")
    try:
        data = json.loads(payload)
    except (ValueError, UnicodeError) as exc:
        raise PublicationAuditError("Verifier did not return valid JSON") from exc
    if not isinstance(data, dict):
        raise PublicationAuditError("Expected a JSON object from image verifier")
    return data

def read_statement(sealed: Path) -> dict:
    path = sealed / "statement.json"
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_OUTPUT:
        raise PublicationAuditError("Signed publisher statement is missing or unsafe")
    return safe_json_bytes(path.read_bytes())

def validate_images(statement: dict, commit: str) -> dict[str, str]:
    if statement.get("schemaVersion") != 2 or statement.get("kind") != publisher.KIND:
        raise PublicationAuditError("Only canonical Phase 11 signed publisher v2 releases are accepted")
    if statement.get("repository") != REPO or statement.get("commit") != commit:
        raise PublicationAuditError("Publisher statement repository/commit mismatch")
    images = statement.get("registryImages")
    if not isinstance(images, dict) or set(images) != set(IMAGES):
        raise PublicationAuditError("All three immutable image references are mandatory")
    for name, prefix in APPROVED.items():
        ref = images[name]
        if not isinstance(ref, str) or not PINNED.fullmatch(ref) or ref.split("@", 1)[0] != prefix:
            raise PublicationAuditError("Invalid registry reference for " + name)
    return images

def run_readonly(args: list[str], timeout: int = 75) -> bytes:
    if len(args) < 3 or args[0] != "crane" or args[1] not in ("digest", "config"):
        raise PublicationAuditError("Only crane registry read operations are permitted")
    try:
        p = subprocess.run(args, capture_output=True, check=False, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise PublicationAuditError("Registry verifier missing or timed out") from exc
    if p.returncode:
        raise PublicationAuditError("Registry lookup rejected or unavailable for pinned image")
    if len(p.stdout) > MAX_OUTPUT:
        raise PublicationAuditError("Registry response exceeds limit")
    return p.stdout

def verify_registry_image(label: str, ref: str) -> dict:
    """Verify registry digest and linux/amd64 config. Official image names do not prove upstream signatures."""
    match = PINNED.fullmatch(ref)
    if label not in APPROVED or not match or ref.split("@", 1)[0] != APPROVED[label]:
        raise PublicationAuditError("Image name or digest is not in the allowlist")
    actual_digest = run_readonly(["crane", "digest", ref], timeout=75).decode("utf-8", "strict").strip()
    if actual_digest != "sha256:" + match.group(1):
        raise PublicationAuditError("Remote registry digest differs from pinned digest: " + label)
    config = safe_json_bytes(run_readonly(["crane", "config", "--platform=linux/amd64", ref], timeout=90))
    if config.get("os") != "linux" or config.get("architecture") != "amd64":
        raise PublicationAuditError("Pinned image lacks an acceptable linux/amd64 configuration: " + label)
    return {"image": ref, "repositoryDigestMatched": True, "linuxAmd64Present": True,
            "upstreamPublisherSignatureVerified": False}

def audit(sealed: Path, source: Path, commit: str, key_sha: str, *, online: bool) -> dict:
    if not SHA40.fullmatch(commit) or not SHA64.fullmatch(key_sha):
        raise PublicationAuditError("Exact 40-char commit and independently pinned public key SHA-256 required")
    checked = publisher.verify(sealed, source, commit, key_sha, require_oci=online)
    if (checked.get("publisherSignatureVerified") is not True
            or checked.get("publisherPublicKeyPinMatched") is not True
            or checked.get("readyForPublicRelease") is not False
            or checked.get("productionCertified") is not False
            or checked.get("published") is not False
            or checked.get("commit") != commit):
        raise PublicationAuditError("Phase 11 release integrity report is not acceptable")
    if online and checked.get("registryAttestationReverified") is not True:
        raise PublicationAuditError("GHCR app attestation was not independently verified")
    stmt = read_statement(sealed)
    images = validate_images(stmt, commit)
    registry = {label: verify_registry_image(label, images[label]) for label in IMAGES} if online else {}
    sha_dir = sealed / "SHA256SUMS"
    if not sha_dir.is_file() or sha_dir.is_symlink():
        raise PublicationAuditError("Missing signed release inventory")
    source_hash = hashlib.sha256(sha_dir.read_bytes()).hexdigest()
    return {
        "schemaVersion": 1,
        "phase": "phase12-public-release-audit-no-publication",
        "status": "registry-and-signature-verified-for-review" if online else "local-signature-verified-for-review",
        "commit": commit, "version": checked.get("version"),
        "sealedChecksumsSha256": source_hash, "zipSha256": checked.get("zipSha256"),
        "publisherSignatureVerified": True, "independentPublisherKeyPinMatched": True,
        "appBuildAttestationVerified": online, "registryDigestsVerified": online,
        "registryImageChecks": registry,
        "mongoPublisherProvenanceVerified": False, "redisPublisherProvenanceVerified": False,
        "runtimeAcceptanceVerified": False, "backupRestoreAcceptanceVerified": False,
        "tlsAaPanelAcceptanceVerified": False, "reviewerApprovalVerified": False,
        "readyForPublicRelease": False, "readyToDeploy": False,
        "productionCertified": False, "published": False,
        "publicReleaseUrl": None, "servicesChanged": False,
    }

def publish_audit_receipt(report: dict, destination: Path) -> None:
    if (not destination.is_absolute() or destination.is_symlink()
            or destination.exists() or destination.resolve() != destination):
        raise PublicationAuditError("Receipt must be a new absolute path; never overwrite")
    parent = destination.parent
    if (not parent.is_dir() or parent.is_symlink() or parent.resolve() != parent
            or (parent.stat().st_mode & 0o022)):
        raise PublicationAuditError("Receipt parent must be an existing private non-symlink directory")
    if any(path == destination or path in destination.parents for path in (Path("/etc"), Path("/usr"), Path("/var"), Path("/root"), Path("/www"), Path("/opt"))):
        raise PublicationAuditError("Receipt must not be saved in a system or production directory")
    payload = (json.dumps(report, sort_keys=True, separators=(",", ":")) + "\n").encode()
    flags = os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(destination, flags, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(payload)
        f.flush()
        os.fsync(f.fileno())

def main() -> int:
    parser = argparse.ArgumentParser(description="Application Standalone signed release + registry audit (NEVER publishes)")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--offline", action="store_true", help="Verify signed release locally; no registry query")
    action.add_argument("--online", action="store_true", help="Reverify GH attestation and 3 images against registry")
    parser.add_argument("--sealed", type=Path, required=True)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--trusted-key-sha256", required=True)
    parser.add_argument("--receipt", type=Path, help="Optional fresh private audit receipt path")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        result = audit(args.sealed, args.source_root, args.commit, args.trusted_key_sha256, online=args.online)
        if args.receipt is not None:
            publish_audit_receipt(result, args.receipt)
        print(json.dumps(result, sort_keys=True, indent=None if args.json else 2))
        return 0
    except (PublicationAuditError, publisher.PublisherError, publisher.rc.ReleaseError,
            publisher.oci.ReleaseGateError, OSError, ValueError, TypeError, KeyError,
            UnicodeError, subprocess.TimeoutExpired) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3

if __name__ == "__main__":
    sys.exit(main())
