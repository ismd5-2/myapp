#!/usr/bin/env python3
"""Read-only verification of a trusted GHCR build artifact and OCI manifest.

Never builds, pulls, logs into a registry, changes production or accesses
deployment SSH credentials. Registry authentication (when used) belongs to a
short-lived GitHub Actions job with packages:read only. Offline mode verifies
the GitHub metadata+artifact but is NOT a registry certificate.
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

REPO = "ismd5/myapp"
IMAGE = "ghcr.io/ismd5/myapp"
SHA = re.compile(r"^[0-9a-f]{40}$")
DIGEST = re.compile(r"^sha256:[a-f0-9]{64}$")
STEPS = {
    "Verify immutable release source and required gates",
    "Build and push immutable release image and portable cache",
    "Confirm digest is published and accessible",
    "Verify private digest pull and clean-builder remote cache reuse",
    "Certify isolated GHCR application and build-free rollback",
    "Certify migration-safe cross-digest GHCR rollback",
    "Certify App and VPS Manager cross-digest rollback",
    "Export verified GHCR release manifest",
    "Upload verified GHCR release manifest",
}


class ProofError(Exception):
    pass


def obj(path: str) -> dict:
    x = json.loads(Path(path).read_text())
    if not isinstance(x, dict):
        raise ProofError("expected JSON object")
    return x


def verified_run(sha: str, run_id: int, artifact: dict, workflow: dict, jobs: dict) -> str:
    if not SHA.fullmatch(sha) or not isinstance(run_id, int) or run_id < 1:
        raise ProofError("invalid SHA or run ID")
    if set(artifact) != {"sha", "digest", "run_id"}:
        raise ProofError("GHCR artifact has unexpected fields")
    digest = artifact["digest"]
    if (artifact["sha"] != sha or artifact["run_id"] != run_id or
            not isinstance(digest, str) or not DIGEST.fullmatch(digest)):
        raise ProofError("artifact SHA/digest/run ID mismatch")
    expected = {
        "id": run_id, "name": "Build image for " + sha,
        "head_branch": "main", "head_sha": sha,
        "event": "workflow_dispatch", "status": "completed",
        "conclusion": "success",
    }
    if any(workflow.get(k) != v for k, v in expected.items()):
        raise ProofError("GitHub workflow run does not match trusted release")
    if (workflow.get("repository") or {}).get("full_name") != REPO:
        raise ProofError("GitHub repository mismatch")
    if (workflow.get("actor") or {}).get("login") not in ("ismd5", "github-actions[bot]"):
        raise ProofError("unexpected GHCR release actor")
    data = jobs.get("jobs")
    if not isinstance(data, list):
        raise ProofError("GitHub jobs list is not an array")
    required = (
        "Verify exact main commit and VPS3 system tests",
        "Build signed-source image and portable registry cache",
    )
    for name in required:
        matches = [x for x in data if x.get("name") == name]
        if len(matches) != 1 or matches[0].get("conclusion") != "success" or matches[0].get("status") != "completed":
            raise ProofError("required GHCR release job did not pass: " + name)
    found = {
        step.get("name")
        for job in data if job.get("name") in required
        for step in job.get("steps", []) if step.get("conclusion") == "success"
    }
    if not STEPS.issubset(found):
        raise ProofError("required GHCR publish/digest/rollback verification steps did not pass")
    return digest


def pull_raw(ref: str) -> bytes:
    try:
        return subprocess.check_output(
            ["docker", "buildx", "imagetools", "inspect", "--raw", ref],
            stderr=subprocess.DEVNULL, timeout=40,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise ProofError("private GHCR manifest unavailable with current read-only credentials") from exc


def sha256(blob: bytes) -> str:
    return "sha256:" + hashlib.sha256(blob).hexdigest()


def verify_manifest(digest: str) -> tuple[str, str]:
    raw = pull_raw(IMAGE + "@" + digest)
    if sha256(raw) != digest:
        raise ProofError("registry index digest mismatch")
    index = json.loads(raw)
    if index.get("schemaVersion") != 2:
        raise ProofError("invalid OCI index schema")
    if "manifests" in index:
        platform = [
            m for m in index.get("manifests", [])
            if m.get("platform", {}).get("os") == "linux"
            and m.get("platform", {}).get("architecture") == "amd64"
        ]
        if len(platform) != 1:
            raise ProofError("unique linux/amd64 image manifest missing")
        child = platform[0].get("digest")
        if not isinstance(child, str) or not DIGEST.fullmatch(child):
            raise ProofError("invalid amd64 child digest")
        child_raw = pull_raw(IMAGE + "@" + child)
        if sha256(child_raw) != child:
            raise ProofError("registry child manifest digest mismatch")
        manifest = json.loads(child_raw)
    else:
        child = digest
        manifest = index
    config = (manifest.get("config") or {}).get("digest")
    if not isinstance(config, str) or not DIGEST.fullmatch(config) or config == digest:
        raise ProofError("invalid/missing independent OCI config digest")
    return child, config


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--sha", required=True)
    p.add_argument("--run-id", required=True, type=int)
    p.add_argument("--expected-digest", required=True)
    p.add_argument("--artifact", required=True)
    p.add_argument("--run-json", required=True)
    p.add_argument("--jobs-json", required=True)
    p.add_argument("--verify-registry", action="store_true")
    p.add_argument("--output")
    args = p.parse_args()
    try:
        digest = verified_run(
            args.sha, args.run_id,
            obj(args.artifact), obj(args.run_json), obj(args.jobs_json)
        )
        if not DIGEST.fullmatch(args.expected_digest) or digest != args.expected_digest:
            raise ProofError("independent expected OCI digest does not match build artifact")
        if not args.verify_registry:
            if args.output:
                raise ProofError("cannot export a certificate without registry verification")
            print("PASS: exact trusted GitHub release/artifact evidence; REGISTRY NOT VERIFIED")
            return 0
        child, config = verify_manifest(digest)
        if args.output:
            pth = Path(args.output)
            if pth.exists():
                raise ProofError("proof output already exists")
            cert = {
                "sha": args.sha,
                "run_id": args.run_id,
                "oci_ref": IMAGE + "@" + digest,
                "oci_index_digest": digest,
                "amd64_manifest_digest": child,
                "oci_config_digest": config,
                "platform": "linux/amd64",
                "registry_verified": True,
                "production_deployed": False,
            }
            old = os.umask(0o077)
            try:
                fd = os.open(pth, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "w") as f:
                    json.dump(cert, f, indent=2)
            finally:
                os.umask(old)
        print("PASS: trusted source, GHCR artifact and private registry OCI manifest independently verified")
        print("OCI manifest " + digest + " | amd64 config " + config)
        return 0
    except (OSError, ValueError, TypeError, KeyError, ProofError, UnicodeError) as exc:
        print("BLOCKED: GHCR read-only OCI evidence: " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
