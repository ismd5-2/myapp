"""Keep signed build evidence in a private draft when Actions storage is full.

This transport never publishes a GitHub release or activates an installer
channel. Independent publisher/Sigstore/source/OCI checks still follow download.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import zipfile

from oci_release import REPO, REPOSITORY_ID

REPO_ID = int(REPOSITORY_ID) if re.fullmatch("[1-9][0-9]{0,15}", REPOSITORY_ID) else None
FILES = frozenset(
    (
        "image-receipt.json",
        "release.zip",
        "app-manifest.json",
        "attestation.jsonl",
        "installer-attestation.jsonl",
        "app-oci.tar.gz",
        "source-evidence.tar.gz",
    )
)
CHECKSUMS = {
    "app-manifest.json": "appManifestSha256",
    "attestation.jsonl": "attestationBundleSha256",
    "installer-attestation.jsonl": "installerAttestationBundleSha256",
    "app-oci.tar.gz": "imageArchiveSha256",
    "source-evidence.tar.gz": "sourceSnapshotSha256",
}
MAX_BYTES = 2 * 1024**3 - 1024**2  # Leave room for ZIP headers below the asset limit.


class EvidenceError(Exception):
    pass


def sha(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def gh(*args) -> dict:
    try:
        result = subprocess.run(["gh", *args], capture_output=True, timeout=1200, check=True, text=True)
        return json.loads(result.stdout) if result.stdout.strip() else {}
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        # GitHub errors and asset URLs can carry temporary credentials.
        raise EvidenceError("Private evidence transport failed; inspect the private workflow") from error


def guard(env: dict, commit: str, api) -> str:
    required = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "GITHUB_REPOSITORY": REPO,
        "GITHUB_REPOSITORY_ID": str(REPO_ID),
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_SHA": commit,
        "RELEASE_SHA": commit,
        "PUBLISH_ENABLED": "true",
        "APPROVAL": "PUBLISH-STANDALONE-IMAGE:" + commit,
    }
    if not re.fullmatch("[a-f0-9]{40}", commit) or any(env.get(k) != v for k, v in required.items()):
        raise EvidenceError("Private evidence requires the approved exact-main hosted release")
    for name in ("GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT"):
        if not re.fullmatch("[1-9][0-9]{0,19}", env.get(name, "")):
            raise EvidenceError("Invalid private evidence run identity")
    repository = api("api", "repos/" + REPO)
    if not REPO_ID or repository.get("id") != REPO_ID or repository.get("private") is not True:
        raise EvidenceError("Evidence must remain in the canonical private repository")
    ref = api("api", "repos/" + REPO + "/git/ref/heads/main")
    if ref.get("object", {}).get("sha") != commit:
        raise EvidenceError("Release source is no longer current main")
    return "standalone-evidence-" + commit + "-" + env["GITHUB_RUN_ID"] + "-" + env["GITHUB_RUN_ATTEMPT"]


def archive(directory: Path, output: Path, commit: str) -> str:
    if (
        directory.is_symlink()
        or directory.resolve() != directory
        or not directory.is_dir()
        or {p.name for p in directory.iterdir()} != FILES
    ):
        raise EvidenceError("Unexpected release evidence inventory")
    size = 0
    before = {}
    for name in FILES:
        path = directory / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size < 1:
            raise EvidenceError("Evidence contains an unsafe or empty file")
        size += path.stat().st_size
        before[name] = sha(path)
    if size > MAX_BYTES:
        raise EvidenceError("Evidence exceeds the private release asset size limit")
    receipt = json.loads((directory / "image-receipt.json").read_bytes())
    if (
        receipt.get("repository") != REPO
        or receipt.get("commit") != commit
        or receipt.get("provenanceProfile") != "sigstore-public-v1"
        or any(
            receipt.get(k) is not True for k in ("imagePublished", "registryVerified", "attestationVerified")
        )
        or any(receipt.get(k) is not False for k in ("readyToDeploy", "productionCertified"))
        or any(before[name] != receipt.get(field) for name, field in CHECKSUMS.items())
    ):
        raise EvidenceError("Evidence receipt/checksums do not match the verified release")
    # Exclusive creation and no clobber: each run/attempt has its own private draft.
    with output.open("xb") as stream:
        output.chmod(0o600)
        with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as bundle:
            for name in sorted(FILES):
                bundle.write(directory / name, name)
        stream.flush()
        os.fsync(stream.fileno())
    if before != {name: sha(directory / name) for name in FILES}:
        raise EvidenceError("Evidence changed during private archive creation")
    return sha(output)


def publish(directory: Path, commit: str, env: dict, *, api=gh) -> dict:
    tag = guard(env, commit, api)
    temporary = Path(env["RUNNER_TEMP"])
    if directory != temporary / "ismd5-image-release" or temporary.resolve() != temporary:
        raise EvidenceError("Private evidence must use the owned runner output")
    output = temporary / "standalone-evidence.zip"
    digest = archive(directory, output, commit)
    body = {
        "tag_name": tag,
        "target_commitish": commit,
        "name": "Private standalone evidence " + commit[:12],
        "body": "Signed build evidence for independent verification. No installer channel activation.",
        "draft": True,
        "prerelease": True,
        "generate_release_notes": False,
    }
    request = temporary / "private-evidence-request.json"
    with request.open("x") as stream:
        json.dump(body, stream)
    created = api("api", "--method", "POST", "repos/" + REPO + "/releases", "--input", str(request))
    if (
        created.get("draft") is not True
        or created.get("tag_name") != tag
        or created.get("target_commitish") != commit
    ):
        raise EvidenceError("GitHub did not create the expected private draft")
    api("release", "upload", tag, str(output), "--repo", REPO)  # Never --clobber or publish.
    release = api("api", "repos/" + REPO + "/releases/" + str(created["id"]))
    assets = release.get("assets", [])
    if (
        release.get("draft") is not True
        or release.get("tag_name") != tag
        or release.get("target_commitish") != commit
        or len(assets) != 1
        or assets[0].get("name") != output.name
        or assets[0].get("size") != output.stat().st_size
        or assets[0].get("digest") != "sha256:" + digest
    ):
        raise EvidenceError("Private draft evidence asset identity/digest verification failed")
    return {
        "repository": REPO,
        "repositoryId": REPO_ID,
        "commit": commit,
        "transport": "private-draft-release",
        "draft": True,
        "releaseId": created["id"],
        "assetId": assets[0]["id"],
        "artifactDigest": "sha256:" + digest,
        "tag": tag,
        "installerChannelActivated": False,
        "productionCertified": False,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Retain signed evidence in a private GitHub draft")
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    args = parser.parse_args()
    os.umask(0o077)
    try:
        print(json.dumps(publish(args.directory, args.commit, dict(os.environ)), sort_keys=True))
    except (EvidenceError, OSError, ValueError, KeyError) as error:
        raise SystemExit(
            "ERROR: " + (str(error) if isinstance(error, EvidenceError) else "Invalid private evidence")
        )


if __name__ == "__main__":
    main()
