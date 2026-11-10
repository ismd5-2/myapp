#!/usr/bin/env python3
"""Refuse stale VPS or unverified AWS deployment targets before any SSH login.

Read-only. The host, hostname, checkout, port, user and trusted public SSH
fingerprint are pinned to the independently inspected production AWS server.
Never prints values from GitHub Secrets or reads their contents from GitHub.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

EXPECTED = {
    "SERVER_HOST": "54.251.95.15",
    "SERVER_PORT": "22",
    "SERVER_USER": "ubuntu",
    "QUANGIT_EXPECTED_DEPLOY_HOSTNAME": "ip-172-31-31-107",
    "QUANGIT_PRODUCTION_APP_DIR": "/www/wwwroot/quangit.pro",
    "QUANGIT_AWS_SSH_FINGERPRINT": "SHA256:itWAECcMBc95I0nI8EmY0GpZ/E+9WkzDsoDnuKUdTEo",
}


class TargetError(Exception):
    pass


def verify(actual: dict) -> None:
    if not isinstance(actual, dict):
        raise TargetError("expected a target settings object")
    if set(actual) != set(EXPECTED):
        raise TargetError("incomplete or unexpected production target settings")
    for key, value in EXPECTED.items():
        if not isinstance(actual[key], str) or actual[key] != value:
            # Never show a rejected value: SERVER_HOST and SERVER_USER
            # may come from GitHub Secrets and should not leak into logs.
            raise TargetError("unapproved production setting: " + key)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--from-env", action="store_true")
    group.add_argument("--fixture", help="Test-only JSON file, no network")
    args = parser.parse_args()
    try:
        actual = (
            {key: os.environ.get(key, "") for key in EXPECTED}
            if args.from_env
            else json.loads(Path(args.fixture).read_text())
        )
        verify(actual)
        print("PASS: explicitly configured AWS target, checkout and pinned ECDSA P-256 SSH fingerprint")
        print("TARGET_GATE_ONLY: no SSH login, no Docker operation, no deployment")
        return 0
    except (OSError, ValueError, KeyError, TypeError, TargetError) as exc:
        print("BLOCKED: production AWS target preflight: " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
