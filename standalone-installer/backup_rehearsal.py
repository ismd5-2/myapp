#!/usr/bin/env python3
"""Phase 14: read-only integrity audit of a *lab-produced* backup/restore rehearsal.

A verifier cannot establish whether an operator actually ran the rehearsal.
Archives, snapshot fingerprints and asserted Docker identities are checked for
consistency; real Docker operations and independent reviews remain separate.
Never invokes docker, mongodump, redis-cli, shell, network or package managers.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys

REPO = os.environ.get("GITHUB_REPOSITORY") or os.environ.get("UPDATE_GITHUB_REPOSITORY", "")
PROJECT = "ismd5-standalone"
KIND = "ismd5-standalone-restore-rehearsal-v1"
HASH = re.compile(r"^[0-9a-f]{64}$")
COMMIT = re.compile(r"^[0-9a-f]{40}$")
DOMAIN = re.compile(r"^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
RESTORE = re.compile(r"^ismd5-dr-([a-f0-9]{12})$")
COLLECTION = re.compile(r"^[a-zA-Z0-9_-]{1,96}$")
BACKUPS = {"mongo": "mongo.archive.gz", "redis": "redis.rdb"}
SNAPSHOTS = {"before": "source-before.json", "restored": "restore-target.json",
             "after": "source-after.json"}
EXACT_FILES = {"rehearsal.json", *BACKUPS.values(), *SNAPSHOTS.values()}
VOLUME_KEYS = {"mongo_data", "mongo_config", "redis_data"}
MAX_JSON = 1024 * 1024
MAX_ARCHIVE = 8 * 1024**3
BLOCK = 1024 * 1024


class RehearsalError(Exception):
    pass


def canonical(value: dict) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode("ascii")


def sha_file(path: Path, *, limit: int) -> tuple[str, int]:
    digest = hashlib.sha256()
    total = 0
    with path.open("rb") as stream:
        while chunk := stream.read(BLOCK):
            total += len(chunk)
            if total > limit:
                raise RehearsalError("Backup/evidence exceeds policy size")
            digest.update(chunk)
    if total < 16:
        raise RehearsalError("Empty or implausibly small backup file")
    return digest.hexdigest(), total


def safe_folder(path: Path) -> None:
    if not path.is_absolute() or path.is_symlink() or path.resolve() != path or not path.is_dir():
        raise RehearsalError("Evidence must be an existing absolute non-symlink directory")
    if path.stat().st_mode & 0o022:
        raise RehearsalError("Evidence folder cannot be group/world-writable")
    if {p.name for p in path.iterdir()} != EXACT_FILES:
        raise RehearsalError("Unexpected, missing or extra evidence files")
    for name in EXACT_FILES:
        p = path / name
        if p.is_symlink() or not p.is_file() or not stat.S_ISREG(p.lstat().st_mode):
            raise RehearsalError("Symlink or unusual file inside backup evidence")
        if p.stat().st_mode & 0o022:
            raise RehearsalError("Evidence file is group/world-writable")


def json_file(path: Path) -> dict:
    if path.stat().st_size > MAX_JSON or path.stat().st_size < 2:
        raise RehearsalError("Evidence JSON outside size limits")
    data = path.read_bytes()
    try:
        parsed = json.loads(data)
    except (UnicodeError, ValueError) as exc:
        raise RehearsalError("Evidence JSON cannot be decoded") from exc
    if not isinstance(parsed, dict) or data != canonical(parsed):
        raise RehearsalError("Evidence JSON must use exact canonical encoding")
    return parsed


def exact_keys(record: object, keys: set[str], label: str) -> dict:
    if not isinstance(record, dict) or set(record) != keys:
        raise RehearsalError("Unexpected or missing " + label + " fields")
    return record


def valid_volume_map(value: object, project: str) -> dict:
    names = exact_keys(value, VOLUME_KEYS, "volume")
    for suffix, identity in names.items():
        if identity != f"{project}_{suffix}":
            raise RehearsalError("Volume is outside the independently named project")
    return names


def volume_ids(value: object) -> dict:
    ids = exact_keys(value, VOLUME_KEYS, "volume identity")
    if any(not isinstance(v, str) or not HASH.fullmatch(v) for v in ids.values()):
        raise RehearsalError("Volume identities must be strict SHA-256 fingerprints")
    if len(set(ids.values())) != len(VOLUME_KEYS):
        raise RehearsalError("Duplicate volume identities detected")
    return ids


def validate_snapshot(data: dict, commit: str, domain: str, *, expected_role: str) -> dict:
    exact_keys(data, {"schemaVersion", "kind", "commit", "domain", "role", "mongo", "redis", "volumeIds"}, "snapshot")
    if (data["schemaVersion"] != 1 or data["kind"] != "ismd5-dr-logical-fingerprint-v1"
            or data["commit"] != commit or data["domain"] != domain or data["role"] != expected_role):
        raise RehearsalError("Snapshot belongs to another release, domain or role")
    mongo = exact_keys(data["mongo"], {"database", "collections", "totalDocuments", "datasetDigest"}, "MongoDB")
    collections = mongo["collections"]
    if (mongo["database"] != "ismd5" or not isinstance(collections, dict)
            or not collections or len(collections) > 200 or "qit_dr_sentinel" not in collections):
        raise RehearsalError("Missing expected MongoDB lab collection inventory")
    total = 0
    for name, item in collections.items():
        if not isinstance(name, str) or not COLLECTION.fullmatch(name):
            raise RehearsalError("Invalid MongoDB collection identifier")
        entry = exact_keys(item, {"count", "sha256"}, "MongoDB collection")
        if (type(entry["count"]) is not int or entry["count"] < 0
                or entry["count"] > 2_000_000 or not isinstance(entry["sha256"], str)
                or not HASH.fullmatch(entry["sha256"])):
            raise RehearsalError("Invalid MongoDB count or digest")
        total += entry["count"]
    if (collections["qit_dr_sentinel"]["count"] < 1 or total < 1
            or type(mongo["totalDocuments"]) is not int or mongo["totalDocuments"] != total
            or not isinstance(mongo["datasetDigest"], str) or not HASH.fullmatch(mongo["datasetDigest"])):
        raise RehearsalError("MongoDB test sentinel or document-count integrity missing")
    redis = exact_keys(data["redis"], {"database", "keys", "datasetDigest", "sentinelPresent"}, "Redis")
    if (type(redis["database"]) is not int or redis["database"] != 0
            or type(redis["keys"]) is not int or not 1 <= redis["keys"] <= 2_000_000
            or not isinstance(redis["datasetDigest"], str) or not HASH.fullmatch(redis["datasetDigest"])
            or redis["sentinelPresent"] is not True):
        raise RehearsalError("Redis source/restore fixture and digest are mandatory")
    volume_ids(data["volumeIds"])
    return data


def audit(folder: Path, commit: str, domain: str, trusted_sha: str) -> dict:
    if (not COMMIT.fullmatch(commit) or not DOMAIN.fullmatch(domain)
            or not HASH.fullmatch(trusted_sha)):
        raise RehearsalError("Independent commit, FQDN and manifest checksum are required")
    safe_folder(folder)
    manifest_path = folder / "rehearsal.json"
    if sha_file(manifest_path, limit=MAX_JSON)[0] != trusted_sha:
        raise RehearsalError("Rehearsal manifest differs from independently trusted SHA-256")
    manifest = json_file(manifest_path)
    exact_keys(manifest, {"schemaVersion", "kind", "repository", "commit", "domain", "sourceProject",
                          "restoreProject", "labMarkerVerified", "fleetResourcesDetected", "sourceVolumes",
                          "restoreVolumes", "archives", "snapshots", "restoreAssertions", "productionCertified"}, "manifest")
    restore_project = manifest["restoreProject"]
    if (manifest["schemaVersion"] != 1 or manifest["kind"] != KIND or not isinstance(manifest["repository"], str)
            or not re.fullmatch("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}", manifest["repository"])
            or manifest["commit"] != commit or manifest["domain"] != domain or manifest["sourceProject"] != PROJECT
            or not isinstance(restore_project, str) or not RESTORE.fullmatch(restore_project)
            or manifest["labMarkerVerified"] is not True or manifest["fleetResourcesDetected"] is not False
            or manifest["productionCertified"] is not False):
        raise RehearsalError("Not an explicitly isolated standalone-lab restore manifest")
    src_vol = valid_volume_map(manifest["sourceVolumes"], PROJECT)
    dst_vol = valid_volume_map(manifest["restoreVolumes"], restore_project)
    if set(src_vol.values()) & set(dst_vol.values()):
        raise RehearsalError("Restore and source volume identities overlap")
    archives = exact_keys(manifest["archives"], set(BACKUPS), "backup archive inventory")
    for key, filename in BACKUPS.items():
        entry = exact_keys(archives[key], {"file", "sha256", "bytes"}, "backup")
        if (entry["file"] != filename or not isinstance(entry["sha256"], str)
                or not HASH.fullmatch(entry["sha256"]) or type(entry["bytes"]) is not int):
            raise RehearsalError("Invalid declared backup name, size or digest")
        digest, size = sha_file(folder / filename, limit=MAX_ARCHIVE)
        if digest != entry["sha256"] or size != entry["bytes"]:
            raise RehearsalError("Backup archive tampered with or size changed")
    with (folder / BACKUPS["redis"]).open("rb") as infile:
        header = infile.read(9)
    if not re.fullmatch(rb"REDIS[0-9]{4}", header):
        raise RehearsalError("Redis artifact is not an RDB-format snapshot")
    snapshot_names = exact_keys(manifest["snapshots"], set(SNAPSHOTS), "snapshot")
    snapshot_values = {}
    for key, filename in SNAPSHOTS.items():
        entry = exact_keys(snapshot_names[key], {"file", "sha256"}, "snapshot evidence")
        if entry["file"] != filename or not isinstance(entry["sha256"], str) or not HASH.fullmatch(entry["sha256"]):
            raise RehearsalError("Unknown snapshot filename or checksum")
        if sha_file(folder / filename, limit=MAX_JSON)[0] != entry["sha256"]:
            raise RehearsalError("Logical snapshot changed after backup or restore")
        snapshot_values[key] = validate_snapshot(json_file(folder / filename), commit, domain,
                                                 expected_role="target" if key == "restored" else "source")
    source_before = snapshot_values["before"]
    source_after = snapshot_values["after"]
    target = snapshot_values["restored"]
    if source_before["volumeIds"] != source_after["volumeIds"]:
        raise RehearsalError("Original source volume identities changed during rehearsal")
    if set(source_before["volumeIds"].values()) & set(target["volumeIds"].values()):
        raise RehearsalError("Restore target reused a source Docker volume")
    for label in ("mongo", "redis"):
        before = source_before[label]
        if before != source_after[label] or before != target[label]:
            raise RehearsalError("Restored data or original source data differs from pre-backup snapshot")
    flags = exact_keys(manifest["restoreAssertions"], {
        "restoreTargetWasEmpty", "noPublishedPorts", "separateDockerNetwork",
        "sourceContainersNotRestarted", "sourceVolumesNotRemoved", "rollbackRetainedAllVolumes",
        "mongoRestoreExitCode", "redisRestoreExitCode", "backupFromQuiescedFixture"}, "restore assertions")
    if (any(flags[name] is not True for name in (
            "restoreTargetWasEmpty", "noPublishedPorts", "separateDockerNetwork",
            "sourceContainersNotRestarted", "sourceVolumesNotRemoved", "rollbackRetainedAllVolumes",
            "backupFromQuiescedFixture"))
            or type(flags["mongoRestoreExitCode"]) is not int or flags["mongoRestoreExitCode"] != 0
            or type(flags["redisRestoreExitCode"]) is not int or flags["redisRestoreExitCode"] != 0):
        raise RehearsalError("Restore isolation, rollback or restore command assertions are missing")
    return {"schemaVersion": 1, "phase": "phase14-backup-restore-rehearsal-audit",
            "status": "offline-evidence-consistent-pending-independent-review",
            "sourceCommit": commit, "domain": domain, "sourceProject": PROJECT,
            "restoreProject": restore_project, "backupSha256Verified": True,
            "redisRdbHeaderVerified": True, "logicalMongoAndRedisFingerprintsMatched": True,
            "sourceVolumeFingerprintsUnchanged": True, "restoreVolumesIsolatedByRecordedIdentities": True,
            "restoreExecutedByThisTool": False, "backupCreatedByThisTool": False,
            "actualDockerStateIndependentlyVerified": False,
            "operatorAssertionsNotLiveProof": True, "productionCertified": False,
            "readyForPublicRelease": False, "readyToDeploy": False,
            "manualLabAcceptanceRequired": True}


def plan(commit: str, domain: str) -> dict:
    if not COMMIT.fullmatch(commit) or not DOMAIN.fullmatch(domain):
        raise RehearsalError("Exact commit and domain required")
    return {"schemaVersion": 1, "phase": "phase14-backup-restore-rehearsal-plan",
            "commit": commit, "domain": domain, "sourceProject": PROJECT,
            "requiredBackups": BACKUPS, "requiredSnapshots": SNAPSHOTS,
            "sampleProjectPrefix": "ismd5-dr-", "restoreMustHaveNoPublishedPorts": True,
            "restoreMustUseNewVolumes": True, "neverRestoreToSource": True,
            "neverPruneOrDeleteDataVolumes": True, "requiresDisposableAuthorizedLab": True,
            "productionCertified": False, "readyToDeploy": False}


def save_receipt_new(path: Path, data: dict) -> None:
    if not path.is_absolute() or path.exists() or path.is_symlink() or path.resolve() != path:
        raise RehearsalError("Receipt requires a new absolute file, without overwrite")
    parent = path.parent
    if (not parent.is_dir() or parent.is_symlink() or parent.resolve() != parent
            or parent.stat().st_mode & 0o022):
        raise RehearsalError("Receipt parent must be private and direct")
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(fd, "wb") as output:
        output.write(canonical(data))
        output.flush()
        os.fsync(output.fileno())


def main() -> int:
    parser = argparse.ArgumentParser(description="Application lab-only backup/restore evidence audit; no Docker execution")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--plan", action="store_true")
    action.add_argument("--audit", action="store_true")
    parser.add_argument("--commit", required=True)
    parser.add_argument("--domain", required=True)
    parser.add_argument("--folder", type=Path)
    parser.add_argument("--trusted-manifest-sha256")
    parser.add_argument("--receipt", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        if args.plan:
            if args.folder or args.trusted_manifest_sha256 or args.receipt:
                raise RehearsalError("Plan cannot use audit evidence or output")
            report = plan(args.commit, args.domain)
        else:
            if args.folder is None or args.trusted_manifest_sha256 is None:
                raise RehearsalError("Audit requires a backup evidence folder and independent manifest SHA-256")
            report = audit(args.folder, args.commit, args.domain, args.trusted_manifest_sha256)
            if args.receipt is not None:
                save_receipt_new(args.receipt, report)
        print(json.dumps(report, sort_keys=True, indent=None if args.json else 2))
        return 0
    except (RehearsalError, OSError, ValueError, TypeError, KeyError, UnicodeError) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
