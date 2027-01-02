#!/usr/bin/env python3
"""Unified, *non-installing* Application Standalone release-to-Compose workflow.

Online and offline sources require an independently trusted ZIP SHA-256 AND a
40-character release commit. Developer Git is source-only; no image or deploy
plan is inferred from an arbitrary repository checkout.

--dry-run uses only auto-cleaned temporary files. --prepare atomically creates
one private, previously nonexistent workspace with validated release, config,
and a secret-free review receipt. This command has NO apply mode.
"""
from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile

from distribution import (
    COMMIT_RE, SHA_RE, MAX_FETCH_BYTES, DistributionError, digest_file, download,
    prepare_bundle, prepare_developer, reject_unsafe_target, verify_bundle,
)
from deploy_engine import (
    DeployPlanError, fqdn, inspect_host, make_plan, prepare as prepare_compose,
    validate_staged_release,
)


class WorkflowError(Exception):
    pass


def exact_source(args: argparse.Namespace) -> None:
    if not COMMIT_RE.fullmatch(args.commit):
        raise WorkflowError("An independently trusted full 40-character --commit is required")
    if args.prepare != (args.workspace is not None):
        raise WorkflowError("--prepare needs --workspace; --dry-run forbids --workspace")
    if args.source == "offline":
        if not args.bundle or not args.sha256 or args.url or args.repo:
            raise WorkflowError("Offline source needs --bundle and independent --sha256 only")
        if not args.bundle.is_absolute() or args.bundle.is_symlink() or not args.bundle.is_file():
            raise WorkflowError("Offline ZIP must be an existing absolute regular file")
    elif args.source == "online":
        if not args.url or not args.sha256 or args.bundle or args.repo:
            raise WorkflowError("Online source needs --url and independent --sha256 only")
    elif args.source == "developer":
        if not args.repo or args.bundle or args.url or args.sha256:
            raise WorkflowError("Developer source needs --repo and exact --commit only")
    else:
        raise WorkflowError("Unsupported source mode")
    if args.sha256 is not None and not SHA_RE.fullmatch(args.sha256):
        raise WorkflowError("An independently trusted lowercase SHA-256 is required")
    fqdn(args.domain)
    if args.workspace is not None:
        reject_unsafe_target(args.workspace)
        # Do not allow creating private staging trees inside shared-writable dirs.
        if args.workspace.parent.stat().st_mode & 0o022:
            raise WorkflowError("Workspace parent must not be writable by group/others")


def atomic_publish(src: Path, dst: Path) -> None:
    """Linux renameat2(RENAME_NOREPLACE); refuse races instead of overwriting."""
    libc = ctypes.CDLL(None, use_errno=True)
    func = getattr(libc, "renameat2", None)
    if func is None:
        raise WorkflowError("Linux no-overwrite atomic publish is unavailable")
    func.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
    func.restype = ctypes.c_int
    if func(-100, os.fsencode(src), -100, os.fsencode(dst), 1):
        raise WorkflowError("Workspace appeared or cannot be published atomically")


def host_identity(report: dict) -> dict:
    host = report["host"]
    return {"domain": report["domain"],
            **{key: host[key] for key in ("os", "version", "arch", "aaPanel", "nginx", "appPort")},
            "existingInstallation": report.get("existingInstallation"),
            "fleetResourcesDetected": report.get("fleetResourcesDetected")}


def write_private_json(path: Path, obj: dict) -> None:
    flags = os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        json.dump(obj, stream, sort_keys=True, indent=2)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())


def build_workflow(args: argparse.Namespace) -> dict:
    exact_source(args)
    # Host check before download, clone or staging; Fleet & vhost blockers fail closed.
    first = inspect_host(args.domain)
    with tempfile.TemporaryDirectory(prefix=".ismd5-workflow-",
                                     dir=args.workspace.parent if args.prepare else None) as tmp:
        temp = Path(tmp)
        work = temp / "workspace"
        work.mkdir(mode=0o700)
        if args.source == "developer":
            developer = prepare_developer(args.repo, args.commit, work / "source")
            if developer.get("commit") != args.commit:
                raise WorkflowError("Developer checkout commit does not match independent pin")
            second = inspect_host(args.domain)
            if host_identity(first) != host_identity(second):
                raise WorkflowError("Host environment changed during source verification")
            receipt = {"schemaVersion": 1, "phase": "source-only-no-apply",
                       "source": "developer", "commit": args.commit, "domain": args.domain,
                       "sourceOnly": True, "readyForComposePreview": False, "applyAllowed": False,
                       "missing": ["signed Docker application release", "three immutable OCI image digests"],
                       "packagesInstalled": False, "containersStarted": False,
                       "nginxChanged": False, "productionCertified": False}
            if args.prepare:
                write_private_json(work / "workflow-receipt.json", receipt)
                reject_unsafe_target(args.workspace)
                atomic_publish(work, args.workspace)
            return {**receipt, "prepared": args.prepare,
                    "workspace": str(args.workspace) if args.prepare else None}

        archive = temp / "bundle.zip"
        if args.source == "online":
            download(args.url, archive)
        else:
            # Snapshot the untrusted original once; all later checks use the copy.
            total = 0
            with args.bundle.open("rb") as source, archive.open("xb") as dst:
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    total += len(chunk)
                    if total > MAX_FETCH_BYTES:
                        raise WorkflowError("Offline ZIP exceeds the safe transport size limit")
                    dst.write(chunk)
        archive_hash = digest_file(archive)
        if archive_hash != args.sha256:
            raise WorkflowError("ZIP SHA-256 does not match independent trusted pin")
        manifest = verify_bundle(archive)
        if manifest.get("commit") != args.commit:
            raise WorkflowError("Release commit does not match independent trusted pin")
        if manifest.get("images"):
            # Phase 4 apply currently blocks docker-save TARs; don't offer unusable plans.
            raise WorkflowError("Offline Docker TAR loading is not certified; use digest-pinned registry release")
        stage = work / "release"
        prepared_manifest = prepare_bundle(archive, stage)
        if prepared_manifest != manifest:
            raise WorkflowError("Release metadata changed during staging")
        checked_manifest = validate_staged_release(stage, args.commit)
        if checked_manifest != manifest:
            raise WorkflowError("Staged source differs from verified ZIP")
        second = inspect_host(args.domain)
        if host_identity(first) != host_identity(second):
            raise WorkflowError("Host environment changed during verified release preparation")
        images = getattr(args, "image_selection", None)
        plan_options = {"image_selection": images} if images is not None else {}
        if getattr(args, "pusher_host", None):
            plan_options["pusher_host"] = args.pusher_host
        if getattr(args, "static_pages", False):
            plan_options["static_pages"] = True
        plan = make_plan(manifest, second, **plan_options)
        if plan.get("installationEnabled") is not False or plan.get("hostServicesChanged") is not False:
            raise WorkflowError("Unexpected executable deployment plan")
        if args.prepare:
            config = work / "config"
            prepare_compose(plan, config)
            actual_plan = json.loads((config / "plan.json").read_text(encoding="utf-8"))
            if actual_plan != plan:
                raise WorkflowError("Prepared Compose plan differs from approved candidate")
        receipt = {"schemaVersion": 1, "phase": "verified-compose-review-no-apply",
                   "source": args.source, "version": manifest["version"],
                   "commit": args.commit, "domain": args.domain,
                   "zipSha256": archive_hash,
                   "manifestSha256": digest_file(stage / "release-manifest.json"),
                   "imageDigests": manifest["registryImages"],
                   "project": plan["project"], "appBinding": plan["appBinding"],
                   "ingress": plan["ingress"], "host": plan["host"],
                   "readyForComposePreview": True, "applyAllowed": False,
                   "runtimeVerified": False, "sourceOnly": False,
                   "packagesInstalled": False, "containersStarted": False,
                   "nginxChanged": False, "fleetUsed": False,
                   "productionCertified": False}
        if args.prepare:
            write_private_json(work / "workflow-receipt.json", receipt)
            # Rehash the staged release immediately before publishing.
            validate_staged_release(stage, args.commit)
            last = inspect_host(args.domain)
            if host_identity(first) != host_identity(last):
                raise WorkflowError("Host changed before atomic workspace publication")
            reject_unsafe_target(args.workspace)
            atomic_publish(work, args.workspace)
        return {**receipt, "prepared": args.prepare,
                "workspace": str(args.workspace) if args.prepare else None}


def main() -> int:
    parser = argparse.ArgumentParser(description="Application standalone source-to-Compose preview; NEVER applies")
    parser.add_argument("--source", choices=("offline", "online", "developer"), required=True)
    parser.add_argument("--domain", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--bundle", type=Path)
    parser.add_argument("--url")
    parser.add_argument("--repo")
    parser.add_argument("--sha256", help="Independently trusted ZIP SHA-256 (online and offline)")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--dry-run", action="store_true")
    action.add_argument("--prepare", action="store_true")
    parser.add_argument("--workspace", type=Path)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        report = build_workflow(args)
        print(json.dumps(report, indent=None if args.json else 2, sort_keys=True))
        return 0
    except (WorkflowError, DistributionError, DeployPlanError, OSError, ValueError,
            TypeError, KeyError) as exc:
        # Never print tokens, signing keys or secret-bearing config; no install action.
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
