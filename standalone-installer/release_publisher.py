#!/usr/bin/env python3
"""Application Standalone Phase 11: offline, no-overwrite release candidate packaging.

Prepare -> external Ed25519 signing -> seal -> independent verify.
An OCI receipt is an *untrusted claim* until --require-oci rechecks a GitHub
attestation. No registry upload, GitHub release, install or production approval.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile

import oci_release as oci
import release_candidate as rc

REPO = oci.REPO
KIND = "ismd5-standalone-publisher-v2"
CANDIDATE_FILES = frozenset(("statement.json", "release.zip", "image-receipt.json", "SHA256SUMS"))
SEALED_FILES = CANDIDATE_FILES | {"publisher.sig", "publisher-public.pem", "seal-report.json"}
CHUNK = 1024 * 1024
OFFLINE_EVIDENCE = {"attestation.jsonl": "attestationBundleSha256", "app-manifest.json": "appManifestSha256",
                    "installer-attestation.jsonl": "installerAttestationBundleSha256"}


class PublisherError(Exception):
    pass


def evidence_files(receipt: dict) -> frozenset[str]:
    present = {name for name, field in OFFLINE_EVIDENCE.items() if field in receipt}
    if present and present != set(OFFLINE_EVIDENCE):
        raise PublisherError("Offline attestation evidence must include bundle and manifest")
    for name in present:
        if not rc.SHA_RE.fullmatch(str(receipt[OFFLINE_EVIDENCE[name]])):
            raise PublisherError("Invalid offline attestation checksum")
    return frozenset(present)


def folder_files(folder: Path, *, sealed=False) -> frozenset[str]:
    return (SEALED_FILES if sealed else CANDIDATE_FILES) | evidence_files(json_file(folder / "image-receipt.json"))


def require_file(path: Path, max_bytes: int) -> None:
    rc.private_regular(path)
    if path.stat().st_size < 1 or path.stat().st_size > max_bytes:
        raise PublisherError("Required input file missing or exceeds size policy")


def require_folder(path: Path, expected: frozenset[str]) -> None:
    if not path.is_absolute() or path.is_symlink() or path.resolve() != path or not path.is_dir():
        raise PublisherError("Release folder must be an absolute non-symlink directory")
    actual = {p.name for p in path.iterdir()}
    if actual != expected:
        raise PublisherError("Missing or unexpected files in release folder")
    for name in expected:
        p = path / name
        if p.is_symlink() or not p.is_file() or not stat.S_ISREG(p.lstat().st_mode):
            raise PublisherError("Release folder contains non-regular input")


def json_file(path: Path, max_size: int = 65536) -> dict:
    require_file(path, max_size)
    try:
        value = json.loads(path.read_bytes())
    except (ValueError, UnicodeError) as exc:
        raise PublisherError("Invalid JSON in release evidence") from exc
    if not isinstance(value, dict):
        raise PublisherError("Release evidence must be a JSON object")
    return value


def hashes(folder: Path, names: set[str] | frozenset[str]) -> bytes:
    return ("".join(f"{rc.sha_file(folder / name)}  {name}\n" for name in sorted(names))).encode()


def check_hashes(folder: Path, names: set[str] | frozenset[str]) -> None:
    require_file(folder / "SHA256SUMS", 4096)
    if (folder / "SHA256SUMS").read_bytes() != hashes(folder, names - {"SHA256SUMS"}):
        raise PublisherError("SHA256SUMS mismatch or unexpected checksum inventory")


def write_file(path: Path, data: bytes) -> None:
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(fd, "wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def copy_new(src: Path, dst: Path, limit: int) -> None:
    require_file(src, limit)
    fd = os.open(dst, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(fd, "wb") as stream, src.open("rb") as incoming:
        size = 0
        while chunk := incoming.read(CHUNK):
            size += len(chunk)
            if size > limit:
                raise PublisherError("Artifact exceeds size policy")
            stream.write(chunk)
        stream.flush()
        os.fsync(stream.fileno())
    if rc.sha_file(src) != rc.sha_file(dst):
        raise PublisherError("Source artifact changed while staging")


def validated_receipt(receipt: dict, commit: str, images: dict, hashes_actual: dict) -> None:
    # A JSON receipt is not itself a cryptographic proof. Verify again at the
    # publishing gate via --require-oci when online CI/registry access exists.
    required = {"schemaVersion": 1, "phase": "ghcr-app-provenance-verified",
                "status": "app-attestation-verified", "repository": REPO, "commit": commit,
                "imageName": oci.IMAGE_NAME,
                "appImage": images["app"],
                "appDigest": images["app"].split("@", 1)[1],
                "mongodb": images["mongodb"], "redis": images["redis"],
                "attestationVerified": True, "registryVerified": True, "imagePublished": True,
                "readyToDeploy": False, "productionCertified": False}
    for key, expected in required.items():
        if key not in receipt or type(receipt[key]) is not type(expected) or receipt[key] != expected:
            raise PublisherError("OCI receipt does not match expected release identity: " + key)
    sources = receipt.get("sourceChecksums")
    if not isinstance(sources, dict) or sources != hashes_actual:
        raise PublisherError("OCI receipt source checksums differ from clean Git checkout")
    if receipt.get("verifiedAttestationCount", 0) < 1:
        raise PublisherError("Missing OCI attestation verification count")


def expected_statement(bundle: Path, receipt_path: Path, source: Path, commit: str) -> dict:
    if not rc.COMMIT_RE.fullmatch(commit):
        raise PublisherError("Exact source commit must be 40 lowercase hex")
    if not oci.REPO_ID.fullmatch(oci.REPOSITORY_ID):
        raise PublisherError("GitHub repository identity unavailable")
    evidence = rc.verified_bundle(bundle, commit)
    if set(evidence["registryImages"]) != set(rc.IMAGES):
        raise PublisherError("Three image digests are required")
    images = evidence["registryImages"]
    if not images["app"].startswith(oci.IMAGE_NAME + "@sha256:"):
        raise PublisherError("App image does not belong to approved GHCR package")
    if not images["mongodb"].startswith("docker.io/library/mongo@sha256:") or not images["redis"].startswith("docker.io/library/redis@sha256:"):
        raise PublisherError("MongoDB and Redis must use approved upstream image names")
    rc.source_evidence(source, REPO, commit)
    # The publisher authenticates a bounded first-parent history from its
    # verified checkout. Private installations need no GitHub credentials.
    history = rc.run(["git", "--no-replace-objects", "-C", str(source), "rev-list",
                      "--first-parent", "--max-count=513", commit]).decode("ascii").splitlines()
    if not history or history[0] != commit or any(not rc.COMMIT_RE.fullmatch(sha) for sha in history):
        raise PublisherError("Invalid source history")
    source_checksums = {}
    for name in oci.REQUIRED_SOURCES:
        file = source / name
        rc.private_regular(file)
        source_checksums[name] = rc.sha_file(file)
    receipt = json_file(receipt_path)
    validated_receipt(receipt, commit, images, source_checksums)
    extra = {}
    if "provenanceProfile" in receipt:
        if receipt["provenanceProfile"] != "sigstore-public-v1":
            raise PublisherError("Unsupported release provenance profile")
        if not evidence_files(receipt):
            raise PublisherError("Sigstore releases require complete portable evidence")
        extra["provenanceProfile"] = receipt["provenanceProfile"]
    for name in evidence_files(receipt):
        file = receipt_path.parent / name
        require_file(file, 4 * 1024 * 1024)
        field = OFFLINE_EVIDENCE[name]
        if rc.sha_file(file) != receipt[field]:
            raise PublisherError("Offline attestation evidence checksum mismatch")
        extra[field] = receipt[field]
    if extra and extra["appManifestSha256"] != images["app"].rsplit(":", 1)[-1]:
        raise PublisherError("App manifest bytes do not match the attested image digest")
    return {
        "schemaVersion": 2, "kind": KIND, "repository": REPO, "repositoryId": oci.REPOSITORY_ID,
        "commit": commit, "version": evidence["version"], "firstParentHistory": history[1:],
        "zipSha256": evidence["zipSha256"],
        "zipManifestSha256": evidence["zipManifestSha256"],
        "imageReceiptSha256": rc.sha_file(receipt_path),
        "sourceChecksums": source_checksums,
        "registryImages": images,
        **extra,
        "claims": {"signatureRequired": True, "receiptIsIndependentAttestation": False,
                   "upstreamMongoProvenanceVerified": False,
                   "upstreamRedisProvenanceVerified": False,
                   "runtimeAccepted": False, "productionCertified": False,
                   "readyForPublicRelease": False, "readyToDeploy": False}
    }


def ensure_statement(folder: Path, source: Path, commit: str) -> dict:
    statement = json_file(folder / "statement.json")
    expected = expected_statement(folder / "release.zip", folder / "image-receipt.json", source, commit)
    if statement != expected or (folder / "statement.json").read_bytes() != rc.canonical(expected):
        raise PublisherError("Release statement is not canonical or does not match authenticated source inputs")
    return expected


def publish_dir(out: Path, writer) -> None:
    rc.refuse_output(out)
    with tempfile.TemporaryDirectory(prefix=".qit-publisher-", dir=out.parent) as temp:
        staging = Path(temp) / "candidate"
        staging.mkdir(mode=0o700)
        writer(staging)
        rc.refuse_output(out)
        rc.publish_new(staging, out)


def prepare(bundle: Path, receipt: Path, source: Path, commit: str, output: Path) -> dict:
    candidate = expected_statement(bundle, receipt, source, commit)

    def make(folder: Path) -> None:
        copy_new(bundle, folder / "release.zip", rc.MAX_ZIP_BYTES)
        copy_new(receipt, folder / "image-receipt.json", 65536)
        for name in evidence_files(json_file(receipt)):
            copy_new(receipt.parent / name, folder / name, 4 * 1024 * 1024)
        recomputed = expected_statement(folder / "release.zip", folder / "image-receipt.json", source, commit)
        if recomputed != candidate:
            raise PublisherError("Release changed while preparing candidate")
        write_file(folder / "statement.json", rc.canonical(candidate))
        write_file(folder / "SHA256SUMS", hashes(folder, folder_files(folder) - {"SHA256SUMS"}))

    publish_dir(output, make)
    return {"status": "unsigned-release-candidate", "version": candidate["version"],
            "statementSha256": rc.sha_file(output / "statement.json"),
            "publisherSignatureVerified": False, "registryAttestationReverified": False,
            "readyForPublicRelease": False, "productionCertified": False,
            "published": False, "path": str(output)}


def validate_signed_release(folder: Path, source: Path, commit: str, key_hash: str) -> dict:
    inventory = folder_files(folder, sealed=True)
    require_folder(folder, inventory)
    check_hashes(folder, inventory)
    statement = ensure_statement(folder, source, commit)
    rc.verify_signature(folder / "statement.json", folder / "publisher.sig",
                        folder / "publisher-public.pem", key_hash)
    seal_report = json_file(folder / "seal-report.json")
    if seal_report != {"schemaVersion": 1, "kind": "publisher-seal-no-upload",
                       "commit": commit, "signatureVerifiedAtSealing": True,
                       "readyForPublicRelease": False, "published": False}:
        raise PublisherError("Sealed release report differs from approved safe state")
    return statement


def seal(candidate: Path, source: Path, commit: str, signature: Path,
         public_key: Path, pin: str, output: Path) -> dict:
    inventory = folder_files(candidate)
    require_folder(candidate, inventory)
    check_hashes(candidate, inventory)
    ensure_statement(candidate, source, commit)
    rc.verify_signature(candidate / "statement.json", signature, public_key, pin)

    def make(folder: Path) -> None:
        for name in inventory - {"SHA256SUMS"}:
            limit = rc.MAX_ZIP_BYTES if name == "release.zip" else 4 * 1024 * 1024 if name in OFFLINE_EVIDENCE else 65536
            copy_new(candidate / name, folder / name, limit)
        copy_new(signature, folder / "publisher.sig", 64)
        copy_new(public_key, folder / "publisher-public.pem", 16384)
        write_file(folder / "seal-report.json", rc.canonical({"schemaVersion": 1,
                   "kind": "publisher-seal-no-upload", "commit": commit,
                   "signatureVerifiedAtSealing": True, "readyForPublicRelease": False, "published": False}))
        write_file(folder / "SHA256SUMS", hashes(folder, folder_files(folder, sealed=True) - {"SHA256SUMS"}))
        # All artifact copies, the signature and the full source binding must
        # be checked again before exposing the sealed directory.
        validate_signed_release(folder, source, commit, pin)

    publish_dir(output, make)
    return {"status": "signed-release-staged-locally", "signatureVerified": True,
            "registryAttestationReverified": False, "readyForPublicRelease": False,
            "productionCertified": False, "published": False, "path": str(output)}


def verify_oci(statement: dict, *, evidence: Path | None = None, gh_binary="gh") -> bool:
    ref = statement["registryImages"]["app"]
    if evidence is not None:
        for name in evidence_files(statement):
            require_file(evidence / name, 4 * 1024 * 1024)
            if rc.sha_file(evidence / name) != statement[OFFLINE_EVIDENCE[name]]:
                raise PublisherError("Offline attestation evidence changed")
        if not evidence_files(statement) or rc.sha_file(evidence / "app-manifest.json") != ref.rsplit(":", 1)[-1]:
            raise PublisherError("Offline evidence is not bound to the attested image")
    if statement.get("provenanceProfile") == "sigstore-public-v1":
        if evidence is None:
            raise PublisherError("Sigstore release requires both portable provenance bundles")
        import online_install
        try:
            with tempfile.TemporaryDirectory(prefix="ismd5-publisher-verifier-") as cache:
                verifier = gh_binary if gh_binary != "gh" else online_install.cosign_verifier(Path(cache))
                online_install.verify_portable_provenance(statement, evidence, verifier=verifier)
        except online_install.InstallError as error:
            raise PublisherError("Independent Sigstore provenance verification failed") from error
        return True
    if "provenanceProfile" in statement:
        raise PublisherError("Unsupported release provenance profile")
    target = str(evidence / "app-manifest.json") if evidence is not None else "oci://" + ref
    options = ["--bundle", str(evidence / "attestation.jsonl"), "--no-public-good", "--deny-self-hosted-runners"] if evidence is not None else []
    raw = oci.cli([gh_binary, "attestation", "verify", target, *options,
                   "--repo", REPO, "--signer-workflow", oci.SIGNER,
                   "--source-digest", statement["commit"],
                   "--source-ref", "refs/heads/main", "--format", "json"], timeout=120)
    try:
        result = json.loads(raw)
    except (UnicodeDecodeError, ValueError) as exc:
        raise PublisherError("Invalid GitHub attestation response") from exc
    if not isinstance(result, list) or not result:
        raise PublisherError("No verified GitHub attestation found")
    return True


def verify(folder: Path, source: Path, commit: str, pin: str, *, require_oci: bool) -> dict:
    statement = validate_signed_release(folder, source, commit, pin)
    verified_oci = (verify_oci(statement, evidence=folder if statement.get("provenanceProfile") == "sigstore-public-v1" else None)
                    if require_oci else False)
    return {"status": "signed-release-integrity-verified", "commit": commit,
            "version": statement["version"], "zipSha256": statement["zipSha256"],
            "publisherSignatureVerified": True, "publisherPublicKeyPinMatched": True,
            "registryAttestationReverified": verified_oci,
            "upstreamMongoProvenanceVerified": False,
            "upstreamRedisProvenanceVerified": False, "productionCertified": False,
            "readyForPublicRelease": False, "readyToDeploy": False, "published": False}


def main() -> int:
    parser = argparse.ArgumentParser(description="Application Standalone release publisher (local-only; no upload)")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--prepare", action="store_true")
    group.add_argument("--seal", action="store_true")
    group.add_argument("--verify", action="store_true")
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--bundle", type=Path)
    parser.add_argument("--image-receipt", type=Path)
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--sealed", type=Path)
    parser.add_argument("--signature", type=Path)
    parser.add_argument("--public-key", type=Path)
    parser.add_argument("--trusted-key-sha256")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--require-oci", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        if args.prepare:
            if not args.bundle or not args.image_receipt or not args.output or any((args.candidate, args.sealed, args.signature, args.public_key, args.trusted_key_sha256, args.require_oci)):
                raise PublisherError("Prepare requires only bundle, image receipt and new output")
            result = prepare(args.bundle, args.image_receipt, args.source_root, args.commit, args.output)
        elif args.seal:
            if not all((args.candidate, args.signature, args.public_key, args.trusted_key_sha256, args.output)) or any((args.bundle, args.image_receipt, args.sealed, args.require_oci)):
                raise PublisherError("Seal requires candidate, signature, public key, independent pin and new output")
            result = seal(args.candidate, args.source_root, args.commit, args.signature, args.public_key,
                          args.trusted_key_sha256, args.output)
        else:
            if not args.sealed or not args.trusted_key_sha256 or any((args.bundle, args.image_receipt, args.candidate, args.signature, args.public_key, args.output)):
                raise PublisherError("Verify requires sealed folder and independently trusted publisher key pin")
            result = verify(args.sealed, args.source_root, args.commit,
                            args.trusted_key_sha256, require_oci=args.require_oci)
        print(json.dumps(result, sort_keys=True, indent=None if args.json else 2))
        return 0
    except (PublisherError, rc.ReleaseError, oci.ReleaseGateError, OSError, ValueError,
            TypeError, KeyError, subprocess.TimeoutExpired) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
