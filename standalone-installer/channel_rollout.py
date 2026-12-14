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
import subprocess
import tempfile
import urllib.request
import zipfile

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
HOSTS = ("lab.quangit.pro", "test.quangit.pro")


class RolloutError(ValueError):
    pass


def gh(*args, data=None):
    try:
        return subprocess.run(["gh", *args], input=data, capture_output=True, check=True, timeout=40).stdout
    except (OSError, subprocess.SubprocessError) as error:
        raise RolloutError("GitHub release metadata or dispatch is unavailable") from error


def api(path):
    suffix = "/" + path if path else ""
    return json.loads(gh("api", f"repos/{REPO}{suffix}"))


def current_main():
    if not online_install.REPO_SLUG.fullmatch(REPO) or not REPOSITORY_ID:
        raise RolloutError("Verified GitHub repository context required")
    repository = api("")
    if repository.get("id") != REPOSITORY_ID or repository.get("full_name") != REPO:
        raise RolloutError("Unexpected canonical repository")
    return api("branches/main")["commit"]["sha"]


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


def permit(sha, args):
    key = args.publisher_key
    if not key.is_absolute() or key.resolve() != key or key.is_symlink() or key.stat().st_mode & 0o077 or key.stat().st_uid != 0:
        raise RolloutError("Unsafe publisher key path or permissions")
    statement = publication_permit.prepare(sha, args.base_image, args.mongodb, args.redis,
                                          distribution_host=args.distribution_host)
    public = online_install.openssl("pkey", "-in", str(key), "-pubout").decode()
    with tempfile.TemporaryDirectory(prefix="standalone-publisher-") as directory:
        path = Path(directory) / "permit.json"
        path.write_bytes(publication_permit.canonical(statement))
        signature = online_install.openssl("pkeyutl", "-sign", "-inkey", str(key), "-rawin", "-in", str(path))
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


def stage_verifier(args, work):
    source = Path(online_install.cosign_verifier(work))
    tools = args.public_root / "tools"
    tools.mkdir(mode=0o755, exist_ok=True)
    if tools.is_symlink() or tools.stat().st_uid != os.geteuid() or tools.stat().st_mode & 0o022:
        raise RolloutError("Unsafe public Standalone tools directory")
    target = args.public_root / online_install.COSIGN_MIRROR_PATH
    if target.is_symlink() or (target.exists() and (
        not target.is_file() or online_install.sha(target) != online_install.COSIGN_SHA256
    )):
        raise RolloutError("Public Sigstore verifier differs from the approved binary")
    if not target.exists():
        with tempfile.TemporaryDirectory(prefix=".standalone-verifier-", dir=tools) as temp:
            staged = Path(temp) / "cosign"
            shutil.copyfile(source, staged)
            staged.chmod(0o644)
            os.link(staged, target)
    return str(source)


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
        with tempfile.TemporaryDirectory(prefix="standalone-staged-") as temp:
            work = Path(temp)
            candidate(args, sha, work)
            statement = json.loads((work / "statement.json").read_bytes())
            digest = statement["registryImages"]["app"].rsplit("@", 1)[-1]
            layout = destination / "oci"
            if not layout.exists():
                registry = oci_mirror.Registry(os.environ.get("GITHUB_ACTOR"), os.environ.get("GH_TOKEN"))
                layout = work / "oci"
                oci_mirror.export(registry, digest, layout)
            oci_mirror.stage_mirror(layout, digest, sha, root)
            stage_databases(args, statement, work)
            if statement.get("provenanceProfile"):
                stage_verifier(args, work)
        return {"status": "already-staged", "commit": sha, "run": build["id"]}
    key = args.publisher_key
    if not key.is_absolute() or key.resolve() != key or key.is_symlink() or key.stat().st_uid != 0 or key.stat().st_mode & 0o077:
        raise RolloutError("Unsafe publisher key path or permissions")
    with tempfile.TemporaryDirectory(prefix=".standalone-stage-", dir=root) as temp:
        work = Path(temp)
        artifacts = work / "artifacts"
        gh("run", "download", str(build["id"]), "--repo", REPO, "--name",
           f"ismd5-standalone-image-receipt-{sha}", "--dir", str(artifacts))
        candidate_dir, sealed = work / "candidate", work / "sealed"
        release_publisher.prepare(artifacts / "release.zip", artifacts / "image-receipt.json", args.source, sha, candidate_dir)
        signature = work / "publisher.sig"
        signature.write_bytes(online_install.openssl("pkeyutl", "-sign", "-inkey", str(key), "-rawin",
                                                      "-in", str(candidate_dir / "statement.json")))
        public = work / "publisher-public.pem"
        public.write_bytes(online_install.openssl("pkey", "-in", str(key), "-pubout"))
        pin = online_install.TRUSTED_PUBLISHER_KEY_SHA256
        release_publisher.seal(candidate_dir, args.source, sha, signature, public, pin, sealed)
        statement = release_publisher.validate_signed_release(sealed, args.source, sha, pin)
        verifier = stage_verifier(args, work) if statement.get("provenanceProfile") else "gh"
        if not release_publisher.verify_oci(statement, evidence=sealed, gh_binary=verifier):
            raise RolloutError("Independent verification of the ZIP and image failed")
        digest = statement["registryImages"]["app"].rsplit("@", 1)[-1]
        registry = oci_mirror.Registry(os.environ.get("GITHUB_ACTOR"), os.environ.get("GH_TOKEN"))
        layout = work / "oci"
        oci_mirror.export(registry, digest, layout)
        if current_main() != sha:
            raise RolloutError("Main changed before staging the verified release")
        serving = work / "serving"
        serving.mkdir(mode=0o755)
        for name in ("statement.json", "release.zip", "image-receipt.json", "app-manifest.json", "attestation.jsonl",
                     "installer-attestation.jsonl", "publisher.sig", "publisher-public.pem"):
            target = serving / name
            shutil.copyfile(sealed / name, target)
            target.chmod(0o644)
        release_candidate.publish_new(serving, destination)
        oci_mirror.stage_mirror(layout, digest, sha, root)
        stage_databases(args, statement, work)
    return {"status": "signed-candidate-staged", "commit": sha, "run": build["id"]}


def candidate(args, sha, directory):
    completed_build(sha)
    online_install.BASE_URL = f"https://{args.distribution_host}/ismd5-installer"
    verified, _ = online_install.verified_release(directory, sha)
    if verified.get("repository") != REPO or verified.get("commit") != sha:
        raise RolloutError("Signed candidate differs from current main")
    root = public_root(args.public_root)
    staged = root / "releases" / sha / "statement.json"
    if not staged.is_file() or staged.resolve() != staged or json.loads(staged.read_bytes()) != verified:
        raise RolloutError("The published candidate does not match the local release directory")
    with zipfile.ZipFile(directory / "release.zip") as bundle:
        files = {name: bundle.read("payload/standalone-installer/" + name)
                 for name in ("online_install.py", "bootstrap.sh")}
    digest = hashlib.sha256(files["online_install.py"]).hexdigest().encode()
    match = re.search(rb"(?m)^client_sha256='([a-f0-9]{64})'$", files["bootstrap.sh"])
    if not match or match.group(1) != digest:
        raise RolloutError("Signed bootstrap and client checksums differ")
    return files, verified


def stage_client(args):
    sha = current_main()
    require_evidence(sha)
    with tempfile.TemporaryDirectory(prefix="standalone-client-") as temp:
        files, _ = candidate(args, sha, Path(temp))
    if current_main() != sha:
        raise RolloutError("Main changed while staging the Standalone client")
    previous = {}
    for name in files:
        path = args.public_root / name
        if path.is_symlink() or not path.is_file() or path.stat().st_uid != 0 or path.stat().st_mode & 0o022:
            raise RolloutError("Expected an owned public bootstrap/client pair")
        previous[name] = path.read_bytes()
    try:
        for name, data in files.items():
            atomic_write(args.public_root / name, data, 0o644)
    except Exception:
        for name, data in previous.items():
            atomic_write(args.public_root / name, data, 0o644)
        raise
    return {"status": "installer-client-staged", "commit": sha}


def activate(args):
    sha = current_main()
    request = require_evidence(sha)
    with tempfile.TemporaryDirectory(prefix="standalone-promote-") as temp:
        files, statement = candidate(args, sha, Path(temp))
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
    if channel.exists() and json.loads(channel.read_bytes()).get("commit") == sha:
        return {"status": "channel-current", "commit": sha, "evidenceRun": request}
    previous = channel.read_bytes() if channel.exists() else None
    if previous is not None:
        atomic_write(args.lock.parent / "previous-latest.json", previous)
    value = {"schemaVersion": 1, "status": "ready", "commit": sha, "repository": REPO}
    atomic_write(channel, (json.dumps(value, sort_keys=True) + "\n").encode(), 0o644)
    return {"status": "channel-activated", "commit": sha, "evidenceRun": request}


def poll(args):
    sha = current_main()
    channel = public_root(args.public_root) / "latest.json"
    if channel.is_file() and not channel.is_symlink() and json.loads(channel.read_bytes()).get("commit") == sha:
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


def verify_cloud_assets(release, commit, statement):
    base = f"https://github.com/{online_install.CLOUD_RELEASE_REPOSITORY}/releases/download/standalone-{commit}"
    with tempfile.TemporaryDirectory(prefix="standalone-cloud-assets-") as temp:
        target = Path(temp)
        for name in online_install.RELEASE_FILES:
            original = release / name
            output = target / name
            online_install.download_file(f"{base}/{name}", output, original.stat().st_size,
                                         redirects=online_install.ReleaseRedirect)
            if online_install.sha(output) != online_install.sha(original):
                raise RolloutError("Public GitHub assets differ from the verified release")
        digest = statement["registryImages"]["app"].rsplit("@", 1)[1]
        # Use anonymous auth deliberately to verify that a new user can pull.
        oci_mirror.Registry().download("manifests", digest, target / "ghcr-manifest")


def export_cloud(args):
    sha = args.commit
    if not online_install.COMMIT.fullmatch(sha):
        raise RolloutError("Cloudflare export requires an exact release commit")
    root = public_root(args.public_root)
    with tempfile.TemporaryDirectory(prefix="standalone-cloud-") as temp:
        work = Path(temp)
        files, statement = candidate(args, sha, work)
        active = {"schemaVersion": 1, "status": "unavailable"}
        if args.ready:
            pointer = root / "latest.json"
            if pointer.is_symlink() or not pointer.is_file():
                raise RolloutError("Unsafe active channel pointer")
            active = json.loads(pointer.read_bytes())
            if active != {"schemaVersion": 1, "status": "ready", "commit": sha}:
                raise RolloutError("Cloudflare activation export requires the exact active VPS release")
            verify_cloud_assets(work, sha, statement)
        # The cloud channel and immutable GitHub assets are separate deployable
        # directories. Publish assets first, then deploy the Pages directory.
        def write(output):
            pages = output / "pages"
            client = pages / "ismd5-installer"
            assets = output / f"standalone-{sha}"
            client.mkdir(parents=True)
            assets.mkdir()
            (pages / "install.sh").write_bytes(files["bootstrap.sh"])
            (client / "client.py").write_bytes(files["online_install.py"])
            (client / "latest.json").write_text(json.dumps(active, sort_keys=True) + "\n")
            (pages / "_headers").write_text(
                "/install.sh\n  Cache-Control: no-store\n"
                "/ismd5-installer/*\n  Cache-Control: no-store\n  X-Content-Type-Options: nosniff\n"
            )
            for name in online_install.RELEASE_FILES:
                shutil.copyfile(work / name, assets / name)

        release_publisher.publish_dir(args.output, write)
    return {"status": "cloud-exported", "commit": sha, "repository": online_install.CLOUD_RELEASE_REPOSITORY,
            "releaseTag": f"standalone-{sha}", "appImage": statement["registryImages"]["app"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lock", type=Path, required=True)
    sub = parser.add_subparsers(dest="action", required=True)
    release = sub.add_parser("dispatch")
    release.add_argument("--publisher-key", type=Path, required=True)
    for name in ("base-image", "mongodb", "redis"):
        release.add_argument("--" + name, required=True)
    promotion = sub.add_parser("activate")
    staging = sub.add_parser("stage-client")
    signed = sub.add_parser("stage-release")
    automated = sub.add_parser("poll")
    cloud = sub.add_parser("export-cloud")
    cloud.add_argument("--commit", required=True)
    cloud.add_argument("--output", type=Path, required=True)
    cloud.add_argument("--ready", action="store_true", help="verify published GitHub assets and export the ready pointer")
    for command in (signed, automated):
        command.add_argument("--source", type=Path, required=True)
        command.add_argument("--mirror-databases", action="store_true")
    automated.add_argument("--publisher-key", type=Path, required=True)
    signed.add_argument("--publisher-key", type=Path, required=True)
    for name in ("base-image", "mongodb", "redis"):
        automated.add_argument("--" + name, required=True)
    for command in (signed, staging, promotion, automated, cloud):
        command.add_argument("--public-root", type=Path, required=True)
    for command in (promotion, automated):
        command.add_argument("--qa-domain", required=True)
        command.add_argument("--install-receipt", type=Path, required=True)
    for command in (release, signed, staging, promotion, automated, cloud):
        command.add_argument("--distribution-host", choices=HOSTS, required=True)
    args = parser.parse_args()
    with publisher_lock(args.lock):
        actions = {"dispatch": dispatch, "stage-release": stage_release,
                   "stage-client": stage_client, "activate": activate, "poll": poll, "export-cloud": export_cloud}
        print(json.dumps(actions[args.action](args)))


if __name__ == "__main__":
    try:
        main()
    except (RolloutError, OSError, ValueError, KeyError) as error:
        raise SystemExit(str(error) if isinstance(error, RolloutError) else "Standalone publication gate did not pass")
