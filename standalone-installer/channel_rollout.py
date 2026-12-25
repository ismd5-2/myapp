"""Independent publisher adapters for the verified Standalone release channel."""

from __future__ import annotations

import argparse
import base64
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat as filemode
import tempfile
import urllib.request

import github_channel
from github_channel import RolloutError, api, gh
import install_recovery
import online_install
import oci_mirror
import publication_permit
import release_candidate
import release_publisher
from install_update import atomic_write
from runtime_probe import accepted, readiness_summary

REPO = online_install.REPOSITORY
REPOSITORY_ID = int(online_install.REPOSITORY_ID) if online_install.REPO_ID.fullmatch(online_install.REPOSITORY_ID) else None
REQUEST = "standalone-main-release.yml"
RELEASE = "standalone-image-release.yml"


def current_main():
    if not online_install.REPO_SLUG.fullmatch(REPO) or ".." in REPO or REPO.endswith("/.") or not REPOSITORY_ID:
        raise RolloutError("Verified GitHub repository context required")
    repository = api("")
    if repository.get("id") != REPOSITORY_ID or repository.get("full_name") != REPO:
        raise RolloutError("Unexpected canonical repository")
    sha = api("branches/main")["commit"]["sha"]
    if not online_install.COMMIT.fullmatch(sha):
        raise RolloutError("Unexpected main revision")
    return sha


def runs(workflow, sha):
    if not online_install.COMMIT.fullmatch(sha):
        raise RolloutError("Invalid exact main commit")
    result = api(f"actions/workflows/{workflow}/runs?head_sha={sha}&per_page=30")
    return sorted(
        (run for run in result["workflow_runs"] if run.get("head_sha") == sha
         and run.get("head_branch") == "main" and run.get("head_repository", {}).get("id") == REPOSITORY_ID),
        key=lambda run: run["id"], reverse=True,
    )


def require_evidence(sha):
    records = runs(REQUEST, sha)
    if not records or records[0].get("status") != "completed" or records[0].get("conclusion") != "success":
        raise RolloutError("Current main has no successful Standalone release request")
    run = records[0]
    if run.get("event") not in ("workflow_run", "workflow_dispatch"):
        raise RolloutError("Unexpected Standalone release request event")
    jobs = api(f"actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs?per_page=100")["jobs"]
    passed = [
        job for job in jobs if job.get("name") == "Verify exact CI and Lab for Standalone publication"
        and job.get("conclusion") == "success"
        and any(step.get("name") == "Verify immutable Standalone source and test evidence"
                and step.get("conclusion") == "success" for step in job.get("steps", []))
    ]
    if len(passed) != 1:
        raise RolloutError("Exact main CI and Lab evidence is incomplete")
    return run["id"]


@contextlib.contextmanager
def publisher_lock(path: Path):
    if os.geteuid() != 0 or path.parent.resolve() != path.parent or path.parent.stat().st_uid != 0:
        raise RolloutError("The publisher requires root and an owned lock directory")
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        stat = os.fstat(fd)
        if stat.st_uid != 0 or stat.st_mode & 0o077:
            raise RolloutError("Unsafe publisher lock permissions")
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def signing_inputs(args):
    """Keep both secrets on the publisher. Pass only a file path to OpenSSL."""
    key = args.publisher_key
    password = getattr(args, "publisher_passphrase_file", None)
    for path in (key, password):
        if path is None:
            continue
        info = path.lstat()
        if (not path.is_absolute() or path.resolve() != path or not filemode.S_ISREG(info.st_mode)
                or info.st_uid != 0 or info.st_mode & 0o077):
            raise RolloutError("Unsafe publisher key or passphrase file")
    if password is not None and key.samefile(password):
        raise RolloutError("Publisher key and passphrase must be separate files")
    options = ("-passin", "file:" + str(password)) if password is not None else ()
    der = online_install.openssl("pkey", "-in", str(key), *options, "-pubout", "-outform", "DER")
    if hashlib.sha256(der).hexdigest() != online_install.TRUSTED_PUBLISHER_KEY_SHA256:
        raise RolloutError("This key does not match the active Standalone publisher")
    return str(key), options


def permit(sha, args):
    key, options = signing_inputs(args)
    statement = publication_permit.prepare(sha, args.base_image, args.mongodb, args.redis,
                                          distribution_host=args.distribution_host)
    public = online_install.openssl("pkey", "-in", key, *options, "-pubout").decode()
    with tempfile.TemporaryDirectory(prefix="standalone-publisher-") as directory:
        path = Path(directory) / "permit.json"
        path.write_bytes(publication_permit.canonical(statement))
        signature = online_install.openssl("pkeyutl", "-sign", "-inkey", key, *options, "-rawin", "-in", str(path))
    envelope = {"statement": statement, "publicKey": public, "signature": base64.b64encode(signature).decode()}
    publication_permit.verify(envelope, publication_permit.expected_inputs(
        sha, args.base_image, args.mongodb, args.redis, distribution_host=args.distribution_host))
    return envelope


def dispatch(args):
    sha = current_main()
    request = require_evidence(sha)
    previous = [run for run in runs(RELEASE, sha) if run.get("event") == "workflow_dispatch"]
    if previous:
        return {"status": "release-already-requested", "commit": sha, "run": previous[0]["id"]}
    envelope = permit(sha, args)
    if current_main() != sha:
        raise RolloutError("Main changed while preparing the signed permit")
    inputs = {"commit_sha": sha, "confirmation": f"PUBLISH-STANDALONE-IMAGE:{sha}",
              "publication_permit": json.dumps(envelope, separators=(",", ":")),
              "distribution_host": args.distribution_host, "evidence_transport": "actions",
              "base_image": args.base_image, "mongodb_image": args.mongodb, "redis_image": args.redis}
    gh("workflow", "run", RELEASE, "--repo", REPO, "--ref", "main", "--json",
       data=json.dumps(inputs).encode())
    return {"status": "release-requested", "commit": sha, "evidenceRun": request}


def probe_clean_install(domain, sha, report, statement):
    if not re.fullmatch(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", domain):
        raise RolloutError("Invalid clean installation domain")
    origin = f"https://{domain}"
    if (report.get("status") != "ready-https" or report.get("phase") != "standalone-install-session"
        or report.get("domain") != domain or report.get("commit") != sha
        or report.get("zipSha256") != statement["zipSha256"]
        or report.get("appImage") != statement["registryImages"]["app"]
        or report.get("setupRequired") is not True or report.get("setupUrl") != origin + "/setup"
        or report.get("ingress", {}).get("publicExactShaReadiness") is not True):
        raise RolloutError("Fresh Standalone installation receipt does not match the candidate")
    opener = urllib.request.build_opener(online_install.NoRedirect())
    with opener.open(origin + "/api/system/ready", timeout=15) as response:
        if not accepted(readiness_summary(response.status, response.read(16384), sha)):
            raise RolloutError("The clean HTTPS installation does not serve the expected SHA")
    with opener.open(origin + "/setup", timeout=15) as response:
        body = response.read(2 * 1024 * 1024)
        if response.status != 200 or b"data-setup-form" not in body:
            raise RolloutError("The clean HTTPS setup page is unavailable")


def completed_build(sha):
    releases = runs(RELEASE, sha)
    if (not releases or releases[0].get("event") != "workflow_dispatch"
        or releases[0].get("status") != "completed" or releases[0].get("conclusion") != "success"
        or releases[0].get("display_title") != "Standalone release " + sha):
        raise RolloutError("No completed successful Standalone build for current main")
    return releases[0]


def public_root(root):
    if (not root.is_absolute() or root.resolve() != root or root.is_symlink()
        or root.stat().st_uid != 0 or root.stat().st_mode & 0o022):
        raise RolloutError("Unsafe public Standalone channel directory")
    return root


def stage_databases(args, statement, work):
    if not getattr(args, "mirror_databases", False):
        return
    for service in ("mongodb", "redis"):
        reference = statement["registryImages"][service]
        digest = reference.rsplit("@", 1)[-1]
        layout = args.public_root / "releases" / statement["commit"] / ("oci-" + service)
        if not layout.exists():
            layout = work / ("oci-" + service)
            oci_mirror.export(oci_mirror.Registry(image=reference), digest, layout)
        oci_mirror.stage_mirror(layout, digest, statement["commit"], args.public_root, service=service)


def prepare_build(source, sha, build, work):
    artifacts = work / "artifacts"
    gh("run", "download", str(build["id"]), "--repo", REPO, "--name",
       f"ismd5-standalone-image-receipt-{sha}", "--dir", str(artifacts))
    candidate_dir = work / "candidate"
    release_publisher.prepare(artifacts / "release.zip", artifacts / "image-receipt.json", source, sha, candidate_dir)
    return candidate_dir


def verify_build(source, sha, work, candidate_dir, signature, public):
    sealed = work / "sealed"
    pin = online_install.TRUSTED_PUBLISHER_KEY_SHA256
    release_publisher.seal(candidate_dir, source, sha, signature, public, pin, sealed)
    statement = release_publisher.validate_signed_release(sealed, source, sha, pin)
    github_channel.client_files(sealed / "release.zip", source)
    verifier = online_install.cosign_verifier(work)
    if not release_publisher.verify_oci(statement, evidence=sealed, gh_binary=verifier):
        raise RolloutError("Independent verification of the ZIP and image failed")
    digest = statement["registryImages"]["app"].rsplit("@", 1)[-1]
    registry = oci_mirror.Registry()
    layout = work / "oci"
    oci_mirror.export(registry, digest, layout)
    return sealed, statement, layout


def stage_release(args):
    sha = current_main()
    require_evidence(sha)
    build = completed_build(sha)
    root = public_root(args.public_root)
    releases = root / "releases"
    destination = releases / sha
    if releases.resolve() != releases or releases.stat().st_uid != 0 or releases.stat().st_mode & 0o022:
        raise RolloutError("Unsafe public Standalone release directory")
    if destination.exists():
        verify_local(args, sha)
        if getattr(args, "mirror_databases", False):
            with tempfile.TemporaryDirectory(prefix="standalone-db-") as temp:
                statement = online_install.load_json(destination / "statement.json")
                digest = statement["registryImages"]["app"].rsplit("@", 1)[1]
                layout = destination / "oci"
                if not layout.exists():
                    layout = Path(temp) / "oci"
                    oci_mirror.export(oci_mirror.Registry(), digest, layout)
                oci_mirror.stage_mirror(layout, digest, sha, root)
                stage_databases(args, statement, Path(temp))
        return {"status": "already-staged", "commit": sha, "run": build["id"]}
    key, options = signing_inputs(args)
    with tempfile.TemporaryDirectory(prefix=".standalone-stage-", dir=root) as temp:
        work = Path(temp)
        candidate_dir = prepare_build(args.source, sha, build, work)
        signature = work / "publisher.sig"
        signature.write_bytes(online_install.openssl("pkeyutl", "-sign", "-inkey", key, *options, "-rawin",
                                                      "-in", str(candidate_dir / "statement.json")))
        public = work / "publisher-public.pem"
        public.write_bytes(online_install.openssl("pkey", "-in", key, *options, "-pubout"))
        sealed, statement, layout = verify_build(args.source, sha, work, candidate_dir, signature, public)
        digest = statement["registryImages"]["app"].rsplit("@", 1)[-1]
        if current_main() != sha:
            raise RolloutError("Main changed before staging the verified release")
        serving = work / "serving"
        serving.mkdir(mode=0o755)
        for name in online_install.RELEASE_FILES:
            target = serving / name
            shutil.copyfile(sealed / name, target)
            target.chmod(0o644)
        release_candidate.publish_new(serving, destination)
        if args.mirror_databases:
            oci_mirror.stage_mirror(layout, digest, sha, root)
            stage_databases(args, statement, work)
    return {"status": "signed-candidate-staged", "commit": sha, "run": build["id"]}


def verify_local(args, sha):
    directory = public_root(args.public_root) / "releases" / sha
    for name in online_install.RELEASE_FILES:
        path = directory / name
        if (path.resolve() != path or not path.is_file() or path.stat().st_uid != os.geteuid()
                or path.stat().st_mode & 0o022):
            raise RolloutError("Unsafe cached release asset")
    online_install.verify_publisher_signature(directory, "statement.json", "publisher.sig")
    statement = online_install.load_json(directory / "statement.json")
    expected = release_publisher.expected_statement(directory / "release.zip", directory / "image-receipt.json",
                                                    args.source, sha)
    if statement != expected or statement.get("provenanceProfile") != online_install.SIGSTORE_PROFILE:
        raise RolloutError("Staged candidate differs from the exact main source")
    if not release_publisher.verify_oci(statement, evidence=directory):
        raise RolloutError("Invalid local provenance")
    return directory, github_channel.client_files(directory / "release.zip", args.source)


def stage_client(args):
    sha = current_main()
    require_evidence(sha)
    completed_build(sha)
    directory, files = verify_local(args, sha)
    if current_main() != sha:
        raise RolloutError("Main changed while staging the Standalone client")
    github_channel.publish_assets(sha, directory)
    # These files are local QA inputs. Nothing is served by the signing host.
    for name, data in files.items():
        atomic_write(args.public_root / name, data, 0o644)
    return {"status": "github-candidate-published", "commit": sha}


def candidate(args, sha):
    completed_build(sha)
    directory, files = verify_local(args, sha)
    return files, github_channel.verify_public(sha, directory)


def activate(args):
    sha = current_main()
    request = require_evidence(sha)
    files, statement = candidate(args, sha)
    root = args.public_root
    for name, expected in files.items():
        if (root / name).is_symlink() or (root / name).read_bytes() != expected:
            raise RolloutError("Deploy the signed bootstrap/client pair before activation")
    receipt = install_recovery.private_json(args.install_receipt)
    probe_clean_install(args.qa_domain, sha, receipt, statement)
    channel = root / "latest.json"
    if channel.is_symlink() or (channel.exists() and (channel.stat().st_uid != os.geteuid() or channel.stat().st_mode & 0o022)):
        raise RolloutError("Unsafe existing Standalone channel pointer")
    if current_main() != sha:
        raise RolloutError("Main changed during installation verification")
    published = github_channel.publish_channel(sha, files)
    previous = channel.read_bytes() if channel.exists() else None
    if previous is not None:
        atomic_write(args.lock.parent / "previous-latest.json", previous)
    pointer = github_channel.channel_tree(sha, files)["ismd5-installer/latest.json"]
    atomic_write(channel, pointer.encode(), 0o644)
    return {"status": "channel-activated", "commit": sha, "channelCommit": published, "evidenceRun": request}


def poll(args):
    sha = current_main()
    channel = public_root(args.public_root) / "latest.json"
    if channel.is_file() and not channel.is_symlink() and json.loads(channel.read_bytes()).get("commit") == sha:
        with tempfile.TemporaryDirectory(prefix="standalone-current-") as temp:
            pointer = Path(temp) / "latest.json"
            online_install.fetch("latest.json", pointer, 8192)
            if pointer.read_bytes() != channel.read_bytes():
                raise RolloutError("The public GitHub channel differs from the local activation record")
        return {"status": "channel-current", "commit": sha}
    require_evidence(sha)
    build = runs(RELEASE, sha)
    if not build:
        return dispatch(args)
    if build[0].get("status") != "completed":
        return {"status": "building", "commit": sha, "run": build[0]["id"]}
    if build[0].get("conclusion") != "success":
        raise RolloutError("Release build failed; keeping the last approved channel")
    staged_record = args.lock.parent / "staged-standalone-release.json"
    staged = install_recovery.private_json(staged_record) if staged_record.is_file() else {}
    if staged != {"commit": sha, "run": build[0]["id"]}:
        stage_release(args)
        stage_client(args)
        save_record = (json.dumps({"commit": sha, "run": build[0]["id"]}) + "\n").encode()
        atomic_write(staged_record, save_record)
    if not args.install_receipt.is_file() or install_recovery.private_json(args.install_receipt).get("commit") != sha:
        return {"status": "awaiting-clean-install", "commit": sha}
    return activate(args)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lock", type=Path, required=True)
    sub = parser.add_subparsers(dest="action", required=True)
    release = sub.add_parser("dispatch")
    for name in ("base-image", "mongodb", "redis"):
        release.add_argument("--" + name, required=True)
    promotion = sub.add_parser("activate")
    staging = sub.add_parser("stage-client")
    signed = sub.add_parser("stage-release")
    automated = sub.add_parser("poll")
    for command in (signed, staging, promotion, automated):
        command.add_argument("--source", type=Path, required=True)
    for command in (signed, automated):
        command.add_argument("--mirror-databases", action="store_true")
    for command in (release, signed, automated):
        command.add_argument("--publisher-key", type=Path, required=True)
        command.add_argument("--publisher-passphrase-file", type=Path,
                             help="Private root-owned file for decrypting the publisher key locally")
    for name in ("base-image", "mongodb", "redis"):
        automated.add_argument("--" + name, required=True)
    for command in (signed, staging, promotion, automated):
        command.add_argument("--public-root", type=Path, required=True, help="Private local staging directory, never served")
    for command in (promotion, automated):
        command.add_argument("--qa-domain", required=True)
        command.add_argument("--install-receipt", type=Path, required=True)
    for command in (release, automated):
        command.add_argument("--distribution-host", choices=("github",), default="github")
    args = parser.parse_args()
    with publisher_lock(args.lock):
        actions = {"dispatch": dispatch, "stage-release": stage_release,
                   "stage-client": stage_client, "activate": activate, "poll": poll}
        print(json.dumps(actions[args.action](args)))


if __name__ == "__main__":
    try:
        main()
    except (RolloutError, OSError, ValueError, KeyError, online_install.InstallError,
            release_candidate.ReleaseError, release_publisher.PublisherError, oci_mirror.MirrorError,
            publication_permit.PermitError) as error:
        raise SystemExit(str(error) if isinstance(error, RolloutError) else "Standalone publication gate did not pass")
