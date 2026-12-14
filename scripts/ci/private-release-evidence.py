#!/usr/bin/env python3
"""Retain GHCR evidence in private drafts or authenticated public Actions receipts.

Only a hosted, trusted exact-main job writes a draft. Docker and verification
jobs retain their existing permissions. This module never deploys or builds.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

# Use names and IDs from a single source, even with partial configuration.
_PREFIX = "" if any(key in os.environ for key in (
    "GITHUB_REPOSITORY", "GITHUB_REPOSITORY_ID", "GITHUB_REPOSITORY_OWNER_ID"
)) else "UPDATE_"
REPO = os.environ.get(_PREFIX + "GITHUB_REPOSITORY", "")
RAW_ID = os.environ.get(_PREFIX + "GITHUB_REPOSITORY_ID", "")
OWNER_ID = os.environ.get(_PREFIX + "GITHUB_REPOSITORY_OWNER_ID", "")
REPO_ID = int(RAW_ID) if re.fullmatch("[1-9][0-9]{0,15}", RAW_ID) else None
MAX_BYTES = 4096
MAX_LOG_BYTES = 256 * 1024
RECEIPT = "PRIVATE_EVIDENCE_RECEIPT_V1 "
KINDS = {
    "build": (
        "portable-build-ghcr.yml",
        "ismd5-ghcr-release.json",
        "run_id",
        ("sha", "digest", "run_id"),
        "Build signed-source image and portable registry cache",
        (
            "Verify isolated builder role and free capacity",
            "Verify immutable checkout",
            "Verify historical rollback image access",
            "Build and push immutable release image and portable cache",
            "Confirm digest is published and accessible",
            "Verify private digest pull and clean-builder remote cache reuse",
            "Certify isolated GHCR application and build-free rollback",
            "Certify ephemeral GHCR private pull and no-build overlay",
            "Certify migration-safe cross-digest GHCR rollback",
            "Certify App and VPS Manager cross-digest rollback",
            "Certify source-style image-ID to GHCR recovery",
            "Export verified GHCR release manifest",
        ),
    ),
    "independent": (
        "ghcr-release-evidence.yml",
        "ismd5-ghcr-independent.json",
        "consumer_run_id",
        ("sha", "digest", "build_run_id", "consumer_run_id"),
        "Independently verify exact GHCR release artifact",
        (
            "Validate immutable triggering run identity",
            "Independently validate exact-main run and downloaded digest artifact",
            "Export independently verified release certificate",
        ),
    ),
    "preactivation": (
        "ghcr-production-certificate.yml",
        "ghcr-preactivation-proof.json",
        "preflight_run_id",
        ("sha", "digest", "build_run_id", "consumer_run_id", "preflight_run_id", "production_activated"),
        "Verify immutable GHCR builder and independent consumer evidence",
        (
            "Validate immutable source and build certificate",
            "Validate matching independent consumer certificate",
            "Export read-only preactivation evidence",
        ),
    ),
    "admission": (
        "ghcr-production-admission.yml",
        "ghcr-production-admission.json",
        "admission_run_id",
        (
            "sha",
            "digest",
            "build_run_id",
            "consumer_run_id",
            "preflight_run_id",
            "admission_run_id",
            "admitted",
            "activation_authorized",
            "production_activated",
        ),
        "Verify certificate chain and refuse production activation",
        (
            "Verify exact-main GHCR build and lab evidence",
            "Verify independent hosted consumer",
            "Admit exact preactivation certificate (still no deployment)",
            "Export inert admission artifact",
        ),
    ),
}


class EvidenceError(Exception):
    pass


def require(value, code):
    if not value:
        raise EvidenceError(code)


def api(*args, raw=False):
    try:
        p = subprocess.run(["gh", *args], capture_output=True, check=True, timeout=120)
        return p.stdout if raw else json.loads(p.stdout) if p.stdout.strip() else {}
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        raise EvidenceError("private_evidence_api_failed") from error


def validate(raw, kind, sha, run_id):
    require(isinstance(raw, bytes) and 0 < len(raw) <= MAX_BYTES, "invalid_manifest_size")
    try:
        value = json.loads(raw)
    except (ValueError, UnicodeError) as error:
        raise EvidenceError("invalid_manifest_json") from error
    config = KINDS[kind]
    require(isinstance(value, dict) and set(value) == set(config[3]), "invalid_manifest_fields")
    require(value["sha"] == sha and re.fullmatch("[a-f0-9]{40}", sha), "manifest_source_mismatch")
    require(
        isinstance(value["digest"], str) and re.fullmatch("sha256:[a-f0-9]{64}", value["digest"]),
        "invalid_digest",
    )
    for name in config[3]:
        if name.endswith("_id"):
            require(type(value[name]) is int and 0 < value[name] < 2**63, "invalid_run_identity")
    require(value[config[2]] == run_id, "manifest_run_mismatch")
    for name in ("production_activated", "activation_authorized"):
        if name in value:
            require(value[name] is False, "production_activation_forbidden")
    if "admitted" in value:
        require(value["admitted"] is True, "admission_missing")
    return value


def identity(kind, sha, run_id, *, finished, call=api):
    require(
        type(run_id) is int and 0 < run_id < 2**63 and re.fullmatch("[a-f0-9]{40}", sha), "invalid_identity"
    )
    require(REPO_ID and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}", REPO),
            "repository_context_required")
    repo = call("api", "repos/" + REPO)
    owner = repo.get("owner") or {}
    require(owner.get("login") == REPO.split("/")[0] and owner.get("type") in ("Organization", "User")
            and type(owner.get("id")) is int and owner["id"] > 0
            and (not OWNER_ID or str(owner["id"]) == OWNER_ID), "repository_owner_mismatch")
    require(repo.get("id") == REPO_ID and repo.get("full_name") == REPO and type(repo.get("private")) is bool
            and repo.get("visibility") == ("private" if repo["private"] else "public")
            and not repo.get("fork") and not repo.get("archived") and not repo.get("disabled"),
            "repository_identity_required")
    main = call("api", "repos/" + REPO + "/git/ref/heads/main")
    require(main.get("object", {}).get("sha") == sha, "stale_main")
    run = call("api", "repos/" + REPO + "/actions/runs/" + str(run_id))
    sender = run.get("actor") or {}
    actor = sender.get("login", "")
    approved = actor == "github-actions[bot]"
    if not approved and type(sender.get("id")) is int and sender["id"] > 0:
        if owner["type"] == "User":
            approved = sender["id"] == owner["id"] and actor == owner["login"]
        elif re.fullmatch("[A-Za-z0-9-]+", actor):
            access = call("api", "repos/" + REPO + "/collaborators/" + actor + "/permission")
            approved = (access.get("permission") in ("admin", "write")
                        and access.get("user", {}).get("id") == sender["id"])
    require(
        run.get("id") == run_id
        and run.get("head_sha") == sha
        and run.get("head_branch") == "main"
        and run.get("event") == "workflow_dispatch"
        and approved
        and run.get("repository", {}).get("id") == REPO_ID and run.get("head_repository", {}).get("id") == REPO_ID
        and run.get("path") == ".github/workflows/" + KINDS[kind][0],
        "untrusted_workflow_run",
    )
    require(type(run.get("run_attempt")) is int and 0 < run["run_attempt"] < 10000, "invalid_attempt")
    if finished:
        require(run.get("status") == "completed" and run.get("conclusion") == "success", "run_not_successful")
    jobs = call("api", "repos/" + REPO + "/actions/runs/" + str(run_id) + "/jobs?per_page=100")["jobs"]
    name, checks = KINDS[kind][4:]
    selected = [job for job in jobs if job.get("name") == name]
    require(
        len(selected) == 1
        and selected[0].get("status") == "completed"
        and selected[0].get("conclusion") == "success",
        "prerequisite_job_not_successful",
    )
    steps = selected[0].get("steps", [])
    require(
        all(
            sum(step.get("name") == check and step.get("conclusion") == "success" for step in steps) == 1
            for check in checks
        ),
        "missing_required_acceptance_step",
    )
    if finished:
        retained = [job for job in jobs if job.get("name") == "Retain private GHCR evidence"]
        require(
            len(retained) == 1
            and retained[0].get("status") == "completed"
            and retained[0].get("conclusion") == "success"
            and sum(
                step.get("name") == "Publish run-bound private evidence"
                and step.get("conclusion") == "success"
                for step in retained[0].get("steps", [])
            )
            == 1,
            "private_retention_not_successful",
        )
    return repo["private"], "ghcr-evidence-" + kind + "-" + sha + "-" + str(run_id) + "-" + str(run["run_attempt"])


def publish(kind, sha, env, *, call=api):
    expected = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "GITHUB_REPOSITORY": REPO,
        "GITHUB_REPOSITORY_ID": str(REPO_ID),
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_SHA": sha,
        "GITHUB_WORKFLOW_REF": REPO + "/.github/workflows/" + KINDS[kind][0] + "@refs/heads/main",
    }
    require(all(env.get(k) == v for k, v in expected.items()), "trusted_hosted_publisher_required")
    require(re.fullmatch("[1-9][0-9]{0,18}", env.get("GITHUB_RUN_ID", "")), "invalid_run_identity")
    run_id = int(env["GITHUB_RUN_ID"])
    raw = env.get("EVIDENCE_JSON", "").encode()
    value = validate(raw, kind, sha, run_id)
    private, tag = identity(kind, sha, run_id, finished=False, call=call)
    require(tag.endswith("-" + env.get("GITHUB_RUN_ATTEMPT", "")), "attempt_mismatch")
    if not private:
        # Public logs may contain only the exact typed, validated evidence
        # fields. Never relay raw input, free text, links, or draft metadata.
        manifest = json.dumps(value, separators=(",", ":"), sort_keys=True)
        return {"transport": "actions-log", "kind": kind, "sha": sha, "run_id": run_id,
                "asset_id": run_id, "tag": tag, "digest": value["digest"], "manifest": manifest,
                "asset_digest": "sha256:" + hashlib.sha256(manifest.encode()).hexdigest()}
    root = Path(env["RUNNER_TEMP"])
    require(root.resolve() == root and root.is_dir(), "private_runner_directory_required")
    path = root / KINDS[kind][1]
    with path.open("xb") as out:
        os.fchmod(out.fileno(), 0o600)
        out.write(raw)
    request = root / "private-ghcr-evidence-request.json"
    body = {
        "tag_name": tag,
        "target_commitish": sha,
        "name": "Private GHCR " + kind + " evidence",
        "draft": True,
        "prerelease": True,
        "body": "Run-bound evidence only. No production activation.",
    }
    with request.open("x") as out:
        os.fchmod(out.fileno(), 0o600)
        json.dump(body, out)
    created = call("api", "--method", "POST", "repos/" + REPO + "/releases", "--input", str(request))
    require(
        created.get("draft") is True
        and created.get("tag_name") == tag
        and created.get("target_commitish") == sha,
        "unexpected_private_draft",
    )
    call("release", "upload", tag, str(path), "--repo", REPO)
    release = call("api", "repos/" + REPO + "/releases/" + str(created["id"]))
    checked = asset(release, tag, sha, kind)
    require(
        checked["digest"] == "sha256:" + hashlib.sha256(raw).hexdigest() and checked["size"] == len(raw),
        "uploaded_digest_mismatch",
    )
    return {
        "transport": "private-draft-release",
        "kind": kind,
        "sha": sha,
        "run_id": run_id,
        "asset_id": checked["id"],
        "digest": value["digest"],
        "tag": tag,
        "asset_digest": checked["digest"],
        "manifest": raw.decode("utf8"),
    }


def asset(release, tag, sha, kind, *, historical=False):
    require(
        release.get("draft") is True
        and release.get("tag_name") == tag
        and release.get("target_commitish") == sha
        and release.get("author", {}).get("login") == "github-actions[bot]",
        "untrusted_private_draft",
    )
    assets = release.get("assets", [])
    require(len(assets) == 1, "unexpected_asset_inventory")
    item = assets[0]
    names = {KINDS[kind][1]}
    if historical:
        names.add(KINDS[kind][1].replace("ismd5-ghcr-", "quangit-ghcr-", 1))
    require(
        type(item.get("id")) is int
        and item["id"] > 0
        and isinstance(item.get("name"), str) and item["name"] in names
        and type(item.get("size")) is int
        and 0 < item["size"] <= MAX_BYTES
        and re.fullmatch("sha256:[a-f0-9]{64}", item.get("digest", ""))
        and item.get("state") == "uploaded",
        "invalid_private_asset",
    )
    return item


def hosted_receipt(kind, sha, run_id, tag, *, call=api, private=True):
    # GitHub hides drafts from read-only GITHUB_TOKENs. The hosted retention
    # job has already checked the API asset SHA before printing this receipt.
    # Fetch ONLY that successful job's authenticated logs, never builder logs.
    jobs = call("api", "repos/" + REPO + "/actions/runs/" + str(run_id) + "/jobs?per_page=100")["jobs"]
    retained = [j for j in jobs if j.get("name") == "Retain private GHCR evidence"]
    require(len(retained) == 1, "retention_log_job_not_unique")
    job = retained[0]
    require(
        type(job.get("id")) is int and job["id"] > 0 and job.get("run_id") == run_id
        and job.get("status") == "completed" and job.get("conclusion") == "success"
        and job.get("labels") == ["ubuntu-24.04"]
        and job.get("runner_group_name") == "GitHub Actions"
        and sum(s.get("name") == "Publish run-bound private evidence" and s.get("conclusion") == "success"
                for s in job.get("steps", [])) == 1,
        "untrusted_hosted_retention_log",
    )
    # CLI rejects ANSI-bearing Actions logs by default, even with captured stdout.
    # Keep these bytes private to the strict receipt parser; never render the log.
    log = call("api", "repos/" + REPO + "/actions/jobs/" + str(job["id"]) + "/logs",
               "--allow-escape-sequences", raw=True)
    require(isinstance(log, bytes) and 0 < len(log) <= MAX_LOG_BYTES, "retention_log_size")
    records = []
    timestamp = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z ")
    for line in log.decode("utf8", errors="strict").splitlines():
        match = timestamp.match(line)
        if match and line[match.end():].startswith(RECEIPT):
            records.append(line[match.end()+len(RECEIPT):])
    require(len(records) == 1, "retention_receipt_not_unique_or_missing")
    require(len(records[0]) <= MAX_BYTES * 3, "retention_receipt_size")
    try:
        receipt = json.loads(records[0])
    except ValueError as error:
        raise EvidenceError("retention_receipt_json") from error
    require(isinstance(receipt, dict) and set(receipt) == {
        "transport", "kind", "sha", "run_id", "asset_id", "digest", "tag", "asset_digest", "manifest"
    }, "retention_receipt_fields")
    require(receipt["transport"] == ("private-draft-release" if private else "actions-log")
            and (private or receipt["asset_id"] == run_id) and receipt["kind"] == kind
            and receipt["sha"] == sha and type(receipt["run_id"]) is int and receipt["run_id"] == run_id
            and receipt["tag"] == tag and type(receipt["asset_id"]) is int and 0 < receipt["asset_id"] < 2**63
            and isinstance(receipt["manifest"], str), "retention_receipt_identity")
    raw = receipt["manifest"].encode("utf8")
    require(0 < len(raw) <= MAX_BYTES
            and receipt["asset_digest"] == "sha256:" + hashlib.sha256(raw).hexdigest(),
            "retention_receipt_asset_digest")
    value = validate(raw, kind, sha, run_id)
    require(receipt["digest"] == value["digest"], "retention_receipt_image_digest")
    return raw


def fetch(kind, sha, run_id, output, *, call=api):
    private, tag = identity(kind, sha, run_id, finished=True, call=call)
    releases = call("api", "repos/" + REPO + "/releases?per_page=100") if private else []
    matches = [item for item in releases if isinstance(item, dict) and item.get("tag_name") == tag]
    require(len(matches) <= 1, "private_draft_not_unique_or_missing")
    if matches:
        item = asset(matches[0], tag, sha, kind, historical=True)
        raw = call("api", "repos/" + REPO + "/releases/assets/" + str(item["id"]),
                   "-H", "Accept: application/octet-stream", raw=True)
        require(isinstance(raw, bytes) and len(raw) == item["size"]
                and "sha256:" + hashlib.sha256(raw).hexdigest() == item["digest"],
                "download_digest_mismatch")
    else:
        raw = hosted_receipt(kind, sha, run_id, tag, call=call, private=private)
    validate(raw, kind, sha, run_id)
    require(
        not output.exists() and not output.is_symlink() and output.parent.resolve() == output.parent,
        "unsafe_output",
    )
    with output.open("xb") as out:
        os.fchmod(out.fileno(), 0o600)
        out.write(raw)


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=("publish", "fetch"))
    p.add_argument("--kind", required=True, choices=KINDS)
    p.add_argument("--sha", required=True)
    p.add_argument("--run-id", type=int)
    p.add_argument("--output", type=Path)
    args = p.parse_args()
    if args.action == "publish":
        print(RECEIPT + json.dumps(publish(args.kind, args.sha, dict(os.environ)), sort_keys=True))
    else:
        require(args.run_id is not None and args.output is not None, "fetch_arguments_required")
        fetch(args.kind, args.sha, args.run_id, args.output)
        print("PRIVATE_RUN_EVIDENCE_VERIFIED")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(
            "PRIVATE_EVIDENCE_BLOCKED:"
            + (str(error) if isinstance(error, EvidenceError) else type(error).__name__),
            file=sys.stderr,
        )
        sys.exit(1)
