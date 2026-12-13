#!/usr/bin/env python3
"""Fail-closed Application Standalone GHCR release gate and attestation verifier.

Does not build, push or deploy itself. The dedicated manual GitHub Actions
workflow performs those steps only after its separately reviewed gates.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from online_install import REPOSITORY, REPOSITORY_ID, REPO_SLUG, REPO_ID

REPO = os.environ.get("GITHUB_REPOSITORY", REPOSITORY)
IMAGE_NAME = "ghcr.io/" + REPO.lower() + "-standalone"
SIGNER = REPO + "/.github/workflows/standalone-image-release.yml"
SHA = re.compile(r"^[0-9a-f]{40}$")
DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")
IMG_REF = re.compile(r"^[a-z0-9][a-z0-9._/-]+@sha256:[0-9a-f]{64}$")
BASE_REF = re.compile(r"^docker\.io/library/node:22-alpine@sha256:[0-9a-f]{64}$")
REQUIRED_SOURCES = ("standalone-installer/Dockerfile.release", "Dockerfile", "package.json", "package-lock.json", ".dockerignore")


class ReleaseGateError(Exception):
    pass


def cli(argv: list[str], timeout: int = 60) -> bytes:
    try:
        p = subprocess.run(argv, check=False, capture_output=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise ReleaseGateError("Required verification command unavailable or timed out") from e
    if p.returncode != 0:
        raise ReleaseGateError("Verification command failed: " + Path(argv[0]).name)
    return p.stdout


def file_sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def validate_pins(args: argparse.Namespace) -> None:
    if not REPO_SLUG.fullmatch(REPO) or ".." in REPO or args.repository != REPO or args.github_repository != REPO:
        raise ReleaseGateError("Release is restricted to the approved source repository")
    if not REPO_ID.fullmatch(REPOSITORY_ID) or getattr(args, "github_repository_id", None) != REPOSITORY_ID:
        raise ReleaseGateError("Release requires the approved immutable repository ID")
    if args.github_ref != "refs/heads/main" or args.github_event != "workflow_dispatch":
        raise ReleaseGateError("Only manual dispatch on the main branch is eligible")
    if not SHA.fullmatch(args.commit) or args.commit != args.github_sha:
        raise ReleaseGateError("Exact full Git SHA must match the workflow checkout")
    if args.approval != "PUBLISH-STANDALONE-IMAGE:" + args.commit:
        raise ReleaseGateError("Missing explicit full-commit publication approval")
    if args.enabled != "true":
        raise ReleaseGateError("Standalone registry publication is administratively disabled")
    if not BASE_REF.fullmatch(args.base_image):
        raise ReleaseGateError("Node base image must be pinned to an official immutable digest")
    for ref, name in ((args.mongodb, "MongoDB"), (args.redis, "Redis")):
        if not IMG_REF.fullmatch(ref):
            raise ReleaseGateError(name + " must be pinned by immutable digest")
    if not args.mongodb.startswith("docker.io/library/mongo@sha256:"):
        raise ReleaseGateError("MongoDB must use the separately reviewed official image")
    if not args.redis.startswith("docker.io/library/redis@sha256:"):
        raise ReleaseGateError("Redis must use the separately reviewed official image")
    root = args.source_root
    if not root.is_absolute() or root.is_symlink() or root.resolve() != root or not root.is_dir():
        raise ReleaseGateError("Source checkout must be a real absolute directory")
    head = cli(["git", "-C", str(root), "rev-parse", "HEAD"]).decode().strip()
    if head != args.commit:
        raise ReleaseGateError("Git checkout HEAD is not the approved release commit")
    origin = cli(["git", "-C", str(root), "config", "--get", "remote.origin.url"]).decode().strip()
    if origin not in (f"https://github.com/{REPO}", f"https://github.com/{REPO}.git",
                      f"git@github.com:{REPO}", f"git@github.com:{REPO}.git"):
        raise ReleaseGateError("Unexpected Git remote origin")
    dirty = cli(["git", "-C", str(root), "status", "--porcelain", "--untracked-files=all"])
    if dirty.strip():
        raise ReleaseGateError("Source checkout is dirty")
    for source in REQUIRED_SOURCES:
        path = root / source
        if not path.is_file() or path.is_symlink():
            raise ReleaseGateError("Missing or unsafe tracked build source: " + source)


def make_gate(args: argparse.Namespace) -> dict:
    validate_pins(args)
    return {
        "schemaVersion": 1,
        "phase": "manual-image-release-gate",
        "status": "eligible-for-protected-build",
        "repository": REPO,
        "repositoryId": REPOSITORY_ID,
        "commit": args.commit,
        "imageName": IMAGE_NAME,
        "baseImage": args.base_image,
        "mongodb": args.mongodb,
        "redis": args.redis,
        "sourceChecksums": {p: file_sha(args.source_root / p) for p in REQUIRED_SOURCES},
        "platform": "linux/amd64",
        "automaticTrigger": False,
        "imagePublished": False,
        "registryVerified": False,
        "attestationVerified": False,
        "signedPublisherRelease": False,
        "readyToDeploy": False,
        "productionCertified": False,
    }


def check_attestation(args: argparse.Namespace) -> dict:
    gate = make_gate(args)
    if not DIGEST.fullmatch(args.image_digest):
        raise ReleaseGateError("OCI image digest must be immutable sha256:HEX64")
    subject = IMAGE_NAME + "@" + args.image_digest
    # GitHub CLI validates Sigstore identity, signed SLSA provenance, OCI
    # subject digest, expected repository, signer workflow and source commit.
    raw = cli(["gh", "attestation", "verify", "oci://" + subject,
               "--repo", REPO, "--signer-workflow", SIGNER,
               "--source-digest", args.commit, "--source-ref", "refs/heads/main",
               "--format", "json"], timeout=120)
    try:
        verified = json.loads(raw)
    except (ValueError, UnicodeDecodeError) as exc:
        raise ReleaseGateError("Invalid GitHub attestation verification output") from exc
    if not isinstance(verified, list) or not verified:
        raise ReleaseGateError("No verified provenance attestation returned")
    # Do not treat output as authentication on its own: the CLI must have
    # returned success while enforcing all constraints above.
    return {**gate, "phase": "ghcr-app-provenance-verified", "status": "app-attestation-verified",
            "appImage": subject, "appDigest": args.image_digest,
            "imagePublished": True, "registryVerified": True,
            "attestationVerified": True, "verifiedAttestationCount": len(verified),
            "mongodbVerified": False, "redisVerified": False,
            "signedPublisherRelease": False, "readyToDeploy": False, "productionCertified": False}


def publish_receipt(path: Path, result: dict) -> None:
    if not path.is_absolute() or path.is_symlink() or path.exists() or path.resolve() != path:
        raise ReleaseGateError("Receipt path must be a new absolute regular-file target")
    parent = path.parent
    if not parent.is_dir() or parent.is_symlink() or parent.resolve() != parent:
        raise ReleaseGateError("Receipt parent must be an existing non-symlink directory")
    if parent.stat().st_mode & 0o022:
        raise ReleaseGateError("Receipt parent must not be writable by other users")
    data = (json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n").encode()
    fd = os.open(path, os.O_EXCL | os.O_CREAT | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(fd, "wb") as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())


def main() -> int:
    parser = argparse.ArgumentParser(description="Guarded manual GHCR image build and SLSA attestation verifier")
    parser.add_argument("--action", choices=("gate", "verify"), required=True)
    parser.add_argument("--repository", default=REPO)
    parser.add_argument("--github-repository", required=True)
    parser.add_argument("--github-repository-id", required=True)
    parser.add_argument("--github-ref", required=True)
    parser.add_argument("--github-event", required=True)
    parser.add_argument("--github-sha", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--approval", required=True)
    parser.add_argument("--enabled", required=True)
    parser.add_argument("--base-image", required=True)
    parser.add_argument("--mongodb", required=True)
    parser.add_argument("--redis", required=True)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--image-digest")
    parser.add_argument("--receipt", type=Path)
    args = parser.parse_args()
    try:
        if args.action == "gate":
            if args.image_digest or args.receipt:
                raise ReleaseGateError("Gate cannot report a published digest")
            report = make_gate(args)
        else:
            if not args.image_digest or args.receipt is None:
                raise ReleaseGateError("Verify requires exact image digest and new receipt location")
            report = check_attestation(args)
            publish_receipt(args.receipt, report)
        print(json.dumps(report, sort_keys=True))
        return 0
    except (ReleaseGateError, OSError, ValueError, TypeError) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
