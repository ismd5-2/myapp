#!/usr/bin/env python3
"""Validate a transferred owner's private CI credential before atomic host rotation."""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import socket
import stat
import subprocess
import tempfile
import urllib.request
import urllib.error

# Use names and IDs from a single source, even with partial configuration.
_PREFIX = "UPDATE_" if "UPDATE_GITHUB_REPOSITORY" in os.environ or "UPDATE_GITHUB_REPOSITORY_ID" in os.environ else ""
REPO = os.environ.get(_PREFIX + "GITHUB_REPOSITORY", "")
RAW_ID = os.environ.get(_PREFIX + "GITHUB_REPOSITORY_ID", "")
REPO_ID = int(RAW_ID) if re.fullmatch("[1-9][0-9]{0,15}", RAW_ID) else None
TARGET = Path("/www/server/app-update/github-token")
BACKUPS = Path("/var/lib/quangit-release/github-credentials")
VERIFIER = Path("/www/server/app-update/verify-release-ci.php")


class Blocked(Exception):
    pass


def require(ok, code):
    if not ok:
        raise Blocked(code)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def api(path, token):
    request = urllib.request.Request(
        "https://api.github.com/" + path,
        headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.github+json",
            "User-Agent": "repository-ci-credential",
        },
    )
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=20) as response:
            require(response.status == 200, "github_api_rejected")
            raw = response.read(2 * 1024 * 1024 + 1)
        require(len(raw) <= 2 * 1024 * 1024, "github_response_too_large")
        result = json.loads(raw)
        require(isinstance(result, dict), "github_response_invalid")
        return result
    except Blocked:
        raise
    except urllib.error.HTTPError as error:
        raise Blocked("github_http_" + str(error.code)) from error
    except Exception as error:
        raise Blocked("github_credential_verification_failed") from error


def secure_read(path, owner):
    require(not path.is_symlink(), "credential_symlink_rejected")
    info = path.stat()
    require(
        stat.S_ISREG(info.st_mode) and info.st_uid == owner and not info.st_mode & 0o077,
        "credential_ownership_rejected",
    )
    require(0 < info.st_size <= 4096, "credential_size_rejected")
    return path.read_bytes()


def verify_access(token, source, sha, request=api, run=subprocess.run):
    require(bool(re.fullmatch(r"[a-f0-9]{40}", sha)), "exact_sha_required")
    require(
        bool(re.fullmatch(r"(?:github_pat_|ghp_)[A-Za-z0-9_]{20,255}", token)), "credential_format_rejected"
    )
    require(REPO_ID and re.fullmatch("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}", REPO),
            "repository_context_required")
    user = request("user", token)
    repo = request("repos/" + REPO, token)
    require(repo.get("id") == REPO_ID and repo.get("full_name") == REPO and type(repo.get("private")) is bool
            and repo.get("visibility") == ("private" if repo["private"] else "public")
            and not repo.get("fork") and not repo.get("archived") and not repo.get("disabled"),
            "verified_repository_required")
    owner = repo.get("owner") or {}
    require(type(user.get("id")) is int and user["id"] > 0 and
            ((user["id"] == owner.get("id") and user.get("login") == owner.get("login")) or
             (repo.get("permissions") or {}).get("admin") is True), "approved_ci_credential_owner_required")
    ref = request("repos/" + REPO + "/git/ref/heads/main", token)
    require(ref.get("object", {}).get("sha") == sha, "current_main_required")
    # Reuse the SAME installed verifier that previously blocked the release.
    # The candidate path is private; no token value is passed in argv or printed.
    env = dict(os.environ, UPDATE_GITHUB_REPOSITORY=REPO, UPDATE_GITHUB_TOKEN_FILE=str(source))
    try:
        result = run(["php", str(VERIFIER), sha], env=env, capture_output=True, timeout=30, check=False)
        require(result.returncode == 0 and len(result.stdout) <= 16384, "installed_ci_gate_rejected")
        evidence = json.loads(result.stdout)
        require(evidence.get("verified") is True and evidence.get("sha") == sha, "exact_ci_not_verified")
    except Blocked:
        raise
    except Exception as error:
        raise Blocked("installed_ci_verification_failed") from error


def directory(path):
    require(path.is_dir() and not path.is_symlink(), "credential_directory_rejected")
    info = path.stat()
    require(info.st_uid == os.geteuid() and not info.st_mode & 0o022, "credential_directory_owner_rejected")


def write_new(path, raw):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as output:
        output.write(raw)
        output.flush()
        os.fsync(output.fileno())


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def persist(token, target, backups):
    directory(target.parent)
    previous = secure_read(target, os.geteuid()) if target.exists() or target.is_symlink() else None
    raw = token.encode("ascii") + b"\n"
    if previous is not None and previous.strip() == raw.strip():
        return "unchanged"
    backups.mkdir(mode=0o700, parents=True, exist_ok=True)
    directory(backups)
    require(not backups.stat().st_mode & 0o077, "credential_backup_directory_private_required")
    if previous is not None:
        backup = backups / ("github-token-" + hashlib.sha256(previous).hexdigest() + ".before")
        if backup.exists() or backup.is_symlink():
            require(secure_read(backup, os.geteuid()) == previous, "credential_backup_changed")
        else:
            write_new(backup, previous)
        sync_directory(backups)
    fd, name = tempfile.mkstemp(prefix=".github-token-", dir=target.parent)
    os.close(fd)
    temporary = Path(name)
    try:
        temporary.chmod(0o600)
        with temporary.open("wb") as output:
            output.write(raw)
            output.flush()
            os.fsync(output.fileno())
        require(
            (secure_read(target, os.geteuid()) if target.exists() or target.is_symlink() else None)
            == previous,
            "credential_changed_during_rotation",
        )
        os.replace(temporary, target)
        sync_directory(target.parent)
    finally:
        temporary.unlink(missing_ok=True)
    return "updated"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--sha", required=True)
    args = parser.parse_args()
    require(
        os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ip-172-31-31-107",
        "approved_aws_root_required",
    )
    require(
        args.input.name == "token"
        and args.input.parent.parent == Path("/tmp")
        and bool(re.fullmatch(r"ismd5-ci-token\.[A-Za-z0-9]{8}", args.input.parent.name)),
        "pipeline_credential_path_required",
    )
    require(args.input.resolve() == args.input, "pipeline_credential_path_rejected")
    incoming_owner = pwd.getpwnam("ubuntu").pw_uid
    info = args.input.parent.stat()
    require(
        info.st_uid == incoming_owner and stat.S_ISDIR(info.st_mode) and not info.st_mode & 0o077,
        "pipeline_credential_directory_rejected",
    )
    raw = secure_read(args.input, incoming_owner)
    token = raw.decode("ascii").strip()
    os.umask(0o077)
    fd = os.open("/tmp/quangit-deploy.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "r+") as lock:
        require(os.fstat(lock.fileno()).st_uid == 0, "deployment_lock_owner_rejected")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise Blocked("deployment_already_running") from error
        verify_access(token, args.input, args.sha)
        result = persist(token, TARGET, BACKUPS)
    print("Host GitHub credential " + result + "; canonical owner/repository and exact-main CI verified")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        code = str(error) if isinstance(error, Blocked) else type(error).__name__
        print("Host GitHub credential BLOCKED: " + code, file=__import__("sys").stderr)
        raise SystemExit(1)
