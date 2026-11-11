#!/usr/bin/env python3
"""Stage an optional host CI credential through pinned SSH stdin, never argv."""
from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]


class Blocked(Exception):
    pass


def checked_path(path):
    if not re.fullmatch(r"/tmp/quangit-ci-token\.[A-Za-z0-9]{8}/token", path):
        raise Blocked("credential_stage_path_rejected")
    return path


def transfer(env, *, cleanup=False, run=subprocess.run):
    token = env.get("QUANGIT_UPDATE_GITHUB_TOKEN", "")
    path = env.get("QUANGIT_CI_CREDENTIAL_PATH", "") if cleanup else ""
    if (cleanup and not path) or (not cleanup and not token):
        return ""
    if not cleanup:
        if not re.fullmatch(r"(?:github_pat_|ghp_)[A-Za-z0-9_]{20,255}", token.strip()):
            raise Blocked("credential_format_rejected")
        token = token.strip()
    else:
        checked_path(path)
    spec = importlib.util.spec_from_file_location(
        "aws_target_guard", ROOT / "scripts/ci/production-aws-target-guard.py"
    )
    guard = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(guard)
    guard.verify({key: env.get(key, "") for key in guard.EXPECTED})
    public = (ROOT / "ops/production/aws-host-ecdsa.pub").read_text().split()
    fingerprint = "SHA256:" + base64.b64encode(
        hashlib.sha256(base64.b64decode(public[1], validate=True)).digest()
    ).decode().rstrip("=")
    if public[0] != "ecdsa-sha2-nistp256" or fingerprint != guard.EXPECTED["QUANGIT_AWS_SSH_FINGERPRINT"]:
        raise Blocked("pinned_public_key_mismatch")
    if not env.get("SERVER_SSH_KEY", "").strip():
        raise Blocked("ssh_credential_missing")
    with tempfile.TemporaryDirectory(prefix="github-ci-ssh-") as temp:
        directory = Path(temp)
        directory.chmod(0o700)
        key = directory / "identity"
        hosts = directory / "known_hosts"
        key.write_text(env["SERVER_SSH_KEY"].strip() + "\n")
        key.chmod(0o600)
        hosts.write_text("quangit-aws-ci-pinned " + " ".join(public[:2]) + "\n")
        hosts.chmod(0o600)
        args = [
            "ssh",
            "-F",
            "/dev/null",
            "-T",
            "-i",
            str(key),
            "-p",
            "22",
            "-o",
            "BatchMode=yes",
            "-o",
            "IdentitiesOnly=yes",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "HostKeyAlgorithms=ecdsa-sha2-nistp256",
            "-o",
            "HostKeyAlias=quangit-aws-ci-pinned",
            "-o",
            "UserKnownHostsFile=" + str(hosts),
            "-o",
            "ConnectTimeout=20",
            "ubuntu@54.251.95.15",
        ]
        check = 'test "$(hostname -s)" = ip-172-31-31-107 && test "$(id -un)" = ubuntu || exit 90; '
        parent = str(Path(path).parent) if cleanup else ""
        remove = (
            check + "set -eu; d=" + parent + "; p=" + path + "; "
            'if [ ! -e "$d" ] && [ ! -L "$d" ]; then exit 0; fi; '
            'test -d "$d" && test ! -L "$d" && test "$(stat -c %u "$d")" = "$(id -u)"; '
            'test "$(stat -c %a "$d")" = 700; '
            'if [ -e "$p" ] || [ -L "$p" ]; then '
            'test -f "$p" && test ! -L "$p" && test "$(stat -c %u "$p")" = "$(id -u)"; '
            'test "$(stat -c %a "$p")" = 600; rm -f -- "$p"; fi; rmdir -- "$d"'
        )
        remote = (
            remove
            if cleanup
            else (
                check + "set -eu; umask 077; d=$(mktemp -d /tmp/quangit-ci-token.XXXXXXXX); "
                'trap \'rm -f -- "$d/token"; rmdir -- "$d"\' EXIT; '
                "trap 'exit 1' HUP INT TERM; "
                'cat > "$d/token"; chmod 600 "$d/token"; printf \'%s\\n\' "$d/token"; '
                "trap - EXIT HUP INT TERM"
            )
        )
        ssh_env = {
            key: value
            for key, value in env.items()
            if key not in ("SERVER_SSH_KEY", "QUANGIT_UPDATE_GITHUB_TOKEN")
        }
        try:
            result = run(
                [*args, remote],
                input=None if cleanup else token.encode("ascii"),
                env=ssh_env,
                capture_output=True,
                timeout=45,
                check=False,
            )
            if result.returncode != 0:
                raise Blocked(
                    "pinned_ssh_credential_cleanup_failed"
                    if cleanup
                    else "pinned_ssh_credential_stage_failed"
                )
            if not cleanup:
                path = checked_path(result.stdout.decode("ascii").strip())
                if env.get("GITHUB_OUTPUT"):
                    with Path(env["GITHUB_OUTPUT"]).open("a") as output:
                        output.write("path=" + path + "\n")
        except Exception as error:
            if isinstance(error, Blocked):
                raise
            raise Blocked("pinned_ssh_credential_transport_failed") from error
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cleanup", action="store_true")
    args = parser.parse_args()
    result = transfer(dict(os.environ), cleanup=args.cleanup)
    print(
        "Host CI credential " + ("cleanup complete" if args.cleanup else "staged over pinned SSH stdin")
        if result
        else "No optional host credential supplied; existing CI gate remains required"
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        code = str(error) if isinstance(error, Blocked) else type(error).__name__
        print("Host CI credential transfer BLOCKED: " + code, file=__import__("sys").stderr)
        raise SystemExit(1)
