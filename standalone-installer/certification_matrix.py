#!/usr/bin/env python3
"""Phase 13: offline verifier for *signed, independently reviewed* disposable-lab evidence.

Never runs Docker, apt/dnf, Nginx, network probes, deploy or restores. A signed
review packet is still an assertion by its issuer, not proof of live operations.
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

SCHEMA = 1
REPO = os.environ.get("GITHUB_REPOSITORY") or os.environ.get("UPDATE_GITHUB_REPOSITORY", "")
PROJECT = "ismd5-standalone"
COMMIT = re.compile(r"^[0-9a-f]{40}$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")
DOMAIN = re.compile(r"^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
CASE_ID = re.compile(r"^(ubuntu-(?:22\.04|24\.04|26\.04)|debian-(?:12|13)|almalinux-9)-(clean|aapanel)$")
SERVICES = frozenset(("compose-inventory", "image-digests", "mongo-redis-auth", "local-readiness", "nginx-site-static-review", "public-https"))
PROFILES = (("ubuntu", "22.04"), ("ubuntu", "24.04"), ("ubuntu", "26.04"),
            ("debian", "12"), ("debian", "13"), ("almalinux", "9"))
INGRESS = ("clean", "aapanel")
CHECKS = ("docker-compose", "fleet-isolation", "network-isolation", "nginx-effective",
          "tls-verified", "mongo-redis-auth", "readiness", "backup-created",
          "restore-in-isolated-target", "restore-data-integrity", "rollback-preserves-volumes",
          "source-and-registry-provenance")
FILES = frozenset(("attestation.json", "attestation.sig", "reviewer-public.pem"))
KEY_PREFIX = bytes.fromhex("302a300506032b6570032100")
MAX_SIGNED = 256 * 1024
MAX_LOG = 128 * 1024


class MatrixError(Exception):
    pass


def required_cases() -> tuple[str, ...]:
    return tuple(f"{os_id}-{version}-{ingress}" for os_id, version in PROFILES for ingress in INGRESS)


def sha_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def canonical(obj: dict) -> bytes:
    return (json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode("ascii")


def verified_file(path: Path, maximum: int) -> bytes:
    if not path.is_absolute() or path.is_symlink() or path.resolve() != path or not path.is_file():
        raise MatrixError("Evidence input must be an absolute, non-symlink regular file")
    st = path.lstat()
    if not stat.S_ISREG(st.st_mode) or st.st_size < 1 or st.st_size > maximum:
        raise MatrixError("Unexpected evidence input type or size")
    return path.read_bytes()


def run_openssl(args: list[str]) -> bytes:
    try:
        result = subprocess.run(["openssl", *args], check=False, capture_output=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise MatrixError("OpenSSL verification tool unavailable") from exc
    if result.returncode:
        raise MatrixError("Invalid Ed25519 publisher key or signature")
    return result.stdout


def signature_ok(folder: Path, key_pin: str) -> None:
    if not HEX64.fullmatch(key_pin):
        raise MatrixError("Independently trusted Ed25519 public key DER fingerprint is required")
    pubkey = folder / "reviewer-public.pem"
    signature = folder / "attestation.sig"
    statement = folder / "attestation.json"
    verified_file(pubkey, 16384)
    der = run_openssl(["pkey", "-pubin", "-in", str(pubkey), "-outform", "DER"])
    if len(der) != 44 or not der.startswith(KEY_PREFIX) or sha_bytes(der) != key_pin:
        raise MatrixError("Review signer is not the approved Ed25519 public key")
    if len(verified_file(signature, 64)) != 64:
        raise MatrixError("Ed25519 signature must be exactly 64 bytes")
    run_openssl(["pkeyutl", "-verify", "-pubin", "-inkey", str(pubkey),
                 "-rawin", "-in", str(statement), "-sigfile", str(signature)])


def matrix_plan(commit: str) -> dict:
    if not COMMIT.fullmatch(commit):
        raise MatrixError("A full independently approved 40-character Git commit is required")
    return {"schemaVersion": SCHEMA, "phase": "phase13-disposable-lab-matrix-plan",
            "repository": REPO, "commit": commit,
            "requiredCases": list(required_cases()),
            "requiredChecks": list(CHECKS), "requiredPhase5Checks": sorted(SERVICES),
            "almalinuxSelinux": "Enforcing", "freshIndependentLabInstancePerCase": True,
            "requiresSignedIndependentReview": True,
            "vps3Deleted": True, "vps1AndVps2Authorized": False,
            "productionCertified": False, "readyToDeploy": False,
            "instruction": "Collect actual disposable-lab evidence, independently review it, then sign the canonical attestation.json externally. No automatic acceptance is performed."}


def is_approved_profile(case: str, os_id: str, version: str, ingress: str, selinux: str) -> bool:
    match = CASE_ID.fullmatch(case)
    if not match or ingress != match.group(2):
        return False
    prefix = match.group(1)
    if prefix == "almalinux-9":
        return os_id == "almalinux" and bool(re.fullmatch(r"9(?:\.[0-9]+)?", version)) and selinux == "Enforcing"
    expected = prefix.split("-", 1)
    return (os_id, version) == tuple(expected) and selinux in ("Disabled", "Permissive", "Enforcing", "not-installed")


def validate_phase5(payload: bytes, domain: str, commit: str) -> None:
    if len(payload) > MAX_LOG:
        raise MatrixError("Phase 5 report too large")
    try:
        report = json.loads(payload)
    except (ValueError, UnicodeError) as exc:
        raise MatrixError("Phase 5 acceptance report is not JSON") from exc
    if not isinstance(report, dict) or report.get("schemaVersion") != 1 or report.get("phase") != "isolated-lab-acceptance":
        raise MatrixError("Not a Phase 5 read-only lab acceptance report")
    if (report.get("status") != "pass" or report.get("domain") != domain or report.get("commit") != commit
            or report.get("project") != PROJECT or report.get("hostServicesChanged") is not False
            or report.get("productionCertified") is not False):
        raise MatrixError("Phase 5 report failed or refers to another installation")
    checks = report.get("checks")
    if (not isinstance(checks, list) or len(checks) != len(SERVICES)
            or {x.get("name") for x in checks if isinstance(x, dict)} != SERVICES
            or any(not isinstance(x, dict) or x.get("status") != "pass" for x in checks)):
        raise MatrixError("Phase 5 runtime, Nginx static and HTTPS checks must all pass")
    # Phase 5 alone cannot certify these; separate Phase 13 evidence is mandatory.
    if set(report.get("pending", [])) != {
            "backup-restore-drill", "nginx-effective-config-validation", "signed-release-provenance"}:
        raise MatrixError("Phase 5 report has missing or unexpected pending gates")


def verified_logs(folder: Path, item: dict, commit: str) -> None:
    entry = item.get("checks")
    if not isinstance(entry, dict) or set(entry) != set(CHECKS):
        raise MatrixError("Evidence must contain every mandatory acceptance check")
    slug = item["case"]
    for check in CHECKS:
        info = entry[check]
        if (not isinstance(info, dict) or set(info) != {"status", "sha256"}
                or info["status"] != "pass" or not isinstance(info["sha256"], str)
                or not HEX64.fullmatch(info["sha256"])):
            raise MatrixError("Acceptance check is missing, malformed, or not PASS: " + check)
        file = folder / "logs" / slug / (check + ".txt")
        if sha_bytes(verified_file(file, MAX_LOG)) != info["sha256"]:
            raise MatrixError("Acceptance evidence log digest mismatch: " + check)
    lab = item.get("phase5")
    if not isinstance(lab, dict) or set(lab) != {"sha256"} or not HEX64.fullmatch(str(lab["sha256"])):
        raise MatrixError("Separate Phase 5 acceptance proof is required")
    payload = verified_file(folder / "logs" / slug / "phase5.json", MAX_LOG)
    if sha_bytes(payload) != lab["sha256"]:
        raise MatrixError("Phase 5 JSON checksum mismatch")
    validate_phase5(payload, item["domain"], commit)


def no_hidden_files(folder: Path, expected: set[Path]) -> None:
    actual = set()
    for entry in folder.rglob("*"):
        if entry.is_symlink():
            raise MatrixError("Symlink inside evidence packet")
        if not entry.is_file() and not entry.is_dir():
            raise MatrixError("Unexpected evidence inode")
        if entry.is_file():
            actual.add(entry.relative_to(folder))
    if actual != expected:
        raise MatrixError("Unexpected, missing or extra evidence files")


def verify_evidence(folder: Path, commit: str, key_pin: str) -> dict:
    if (not folder.is_absolute() or not folder.is_dir() or folder.is_symlink()
            or folder.resolve() != folder or (folder.stat().st_mode & 0o022)):
        raise MatrixError("A private absolute evidence packet directory is required")
    if not COMMIT.fullmatch(commit):
        raise MatrixError("Independent exact source commit is required")
    # Reject all foreign files/symlink paths *before* opening any evidence.
    inventory = {Path(name) for name in FILES}
    for slug in required_cases():
        inventory.add(Path("logs") / slug / "phase5.json")
        inventory.update(Path("logs") / slug / (name + ".txt") for name in CHECKS)
    no_hidden_files(folder, inventory)
    data = verified_file(folder / "attestation.json", MAX_SIGNED)
    try:
        statement = json.loads(data)
    except (ValueError, UnicodeError) as exc:
        raise MatrixError("Invalid signed attestation JSON") from exc
    if not isinstance(statement, dict) or data != canonical(statement):
        raise MatrixError("Attestation must use exact canonical JSON bytes")
    if (statement.get("schemaVersion") != SCHEMA or statement.get("kind") != "ismd5-phase13-lab-evidence-v1"
            or statement.get("repository") != REPO or statement.get("commit") != commit
            or statement.get("project") != PROJECT or statement.get("synthetic") is not False
            or statement.get("productionCertified") is not False or statement.get("readyToDeploy") is not False):
        raise MatrixError("Signed packet identity or non-production safety claims are invalid")
    cases = statement.get("cases")
    if not isinstance(cases, list) or len(cases) != len(required_cases()):
        raise MatrixError("Incomplete disposable-lab OS/ingress matrix")
    expected = {Path(s) for s in FILES}
    hosts: set[str] = set()
    case_ids: set[str] = set()
    for item in cases:
        if not isinstance(item, dict) or set(item) != {"case", "os", "version", "ingress", "selinux", "arch", "hostFingerprint", "domain", "labMarkerVerified", "fleetResourcesDetected", "checks", "phase5"}:
            raise MatrixError("Unexpected or missing case identity fields")
        slug = item["case"]
        if not isinstance(slug, str) or slug in case_ids or not is_approved_profile(slug, item["os"], item["version"], item["ingress"], item["selinux"]):
            raise MatrixError("Unsupported, duplicate or mismatched OS/ingress scenario")
        case_ids.add(slug)
        if (item["arch"] != "x86_64" or item["labMarkerVerified"] is not True
                or item["fleetResourcesDetected"] is not False or not isinstance(item["domain"], str)
                or not DOMAIN.fullmatch(item["domain"])):
            raise MatrixError("Lab ownership, architecture, domain or Fleet isolation invalid")
        ident = item["hostFingerprint"]
        if not isinstance(ident, str) or not HEX64.fullmatch(ident) or ident in hosts:
            raise MatrixError("Each scenario requires a unique disposable lab-instance fingerprint")
        hosts.add(ident)
        verified_logs(folder, item, commit)
        for key in CHECKS:
            expected.add(Path("logs") / slug / (key + ".txt"))
        expected.add(Path("logs") / slug / "phase5.json")
    if case_ids != set(required_cases()):
        raise MatrixError("Matrix does not include all approved distro+ingress combinations")
    no_hidden_files(folder, expected)
    signature_ok(folder, key_pin)
    return {"schemaVersion": SCHEMA, "phase": "phase13-signed-lab-matrix-review",
            "status": "signed-evidence-complete-for-independent-review",
            "scenarios": len(cases), "checksBoundBySignature": len(cases) * (len(CHECKS) + 1),
            "sourceCommit": commit, "publisherSignatureVerified": True,
            "claimsIndependentlyObservedByTool": False, "realHostExecutionPerformed": False,
            "issuerAssertionsNotIndependentProof": True,
            "readyForPublicRelease": False, "readyToDeploy": False, "productionCertified": False,
            "manualAcceptanceRequired": True}


def main() -> int:
    parser = argparse.ArgumentParser(description="Phase 13 offline lab certification evidence reviewer; never deploys")
    command = parser.add_mutually_exclusive_group(required=True)
    command.add_argument("--plan", action="store_true")
    command.add_argument("--audit", action="store_true")
    parser.add_argument("--commit", required=True)
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--trusted-reviewer-key-sha256")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        if args.plan:
            if args.evidence or args.trusted_reviewer_key_sha256:
                raise MatrixError("Planning cannot use evidence or a reviewer key")
            result = matrix_plan(args.commit)
        else:
            if args.evidence is None or args.trusted_reviewer_key_sha256 is None:
                raise MatrixError("Audit requires a signed evidence folder and independent reviewer key pin")
            result = verify_evidence(args.evidence, args.commit, args.trusted_reviewer_key_sha256)
        print(json.dumps(result, sort_keys=True, indent=None if args.json else 2))
        return 0
    except (MatrixError, OSError, ValueError, TypeError, KeyError, UnicodeError) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
