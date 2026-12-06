#!/usr/bin/env python3
"""Exact-source SLSA predicate; only keyless cosign can authenticate this claim."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess

import oci_release
from online_install import BUILD_TYPE, REPOSITORY_ID, issuer_profile


def predicate(commit, kind, source_checksums):
    if not re.fullmatch("[a-f0-9]{40}", commit) or kind not in {"preflight", "app-manifest", "installer-zip"}:
        raise ValueError("Unexpected source or attestation purpose")
    if set(source_checksums) != set(oci_release.REQUIRED_SOURCES) or any(
        not isinstance(v, str) or not re.fullmatch("[a-f0-9]{64}", v) for v in source_checksums.values()
    ):
        raise ValueError("Missing exact build source checksums")
    signer, _ = issuer_profile(oci_release.REPO)
    return {
        "buildDefinition": {
            "buildType": BUILD_TYPE,
            "externalParameters": {
                "repository": oci_release.REPO,
                "repositoryId": REPOSITORY_ID,
                "commit": commit,
                "workflow": signer,
                "artifactKind": kind,
                "sourceChecksums": source_checksums,
                "runnerEnvironment": "github-hosted",
            },
            "resolvedDependencies": [
                {"uri": "git+https://github.com/" + oci_release.REPO, "digest": {"gitCommit": commit}}
            ],
        },
        "runDetails": {"builder": {"id": signer}},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--kind", choices=("preflight", "app-manifest", "installer-zip"), required=True)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise ValueError("Provenance emission requires the actual GitHub-hosted runner")
    if (
        os.environ.get("GITHUB_REPOSITORY") != oci_release.REPO
        or os.environ.get("GITHUB_REPOSITORY_ID") != REPOSITORY_ID
    ):
        raise ValueError("Provenance requires the approved immutable repository identity")
    root = args.source_root
    if not root.is_absolute() or root.is_symlink() or root.resolve() != root:
        raise ValueError("Unsafe source checkout")
    head = (
        subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, check=True)
        .stdout.decode()
        .strip()
    )
    if head != args.commit:
        raise ValueError("Source SHA differs from attestation")
    checksums = {name: oci_release.file_sha(root / name) for name in oci_release.REQUIRED_SOURCES}
    value = predicate(args.commit, args.kind, checksums)
    with args.output.open("x") as output:
        output.write(json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
