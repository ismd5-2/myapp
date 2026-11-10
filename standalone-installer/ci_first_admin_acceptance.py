#!/usr/bin/env python3
"""Actual first-admin/login/upload/restart regression on a disposable CI app.

No publisher, production credentials, user VPS or public ingress is involved.
Only the named, independently owned runner project may be inspected/restarted.
"""
import argparse
import hashlib
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
import urllib.request
import urllib.error

import ci_backup_acceptance as db
import install_session
from runtime_probe import NoRedirect


class SetupAlreadyCompleted(RuntimeError):
    pass


def create_admin(port: int, domain: str, commit: str, credentials: dict, *, require_form=True) -> None:
    """Exercise the existing browser setup routes on the owned CI app only."""
    if not install_session.apply_engine.ready(port, commit):
        raise RuntimeError("WEB_SETUP_WRONG_RELEASE_OR_UNREADY")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    headers = {"Host": domain, "Origin": "https://" + domain, "X-Forwarded-Proto": "https"}
    # The second POST must prove the API rejects setup once an admin exists.
    # GET /setup then legitimately redirects; the first call must render a form.
    request = urllib.request.Request(f"http://127.0.0.1:{port}/setup", headers=headers)
    try:
        with opener.open(request, timeout=30) as response:
            body = response.read(1024 * 1024)
            if response.status != 200 or b"data-setup-form" not in body:
                raise RuntimeError("WEB_SETUP_FORM_NOT_RENDERED")
    except urllib.error.HTTPError as error:
        if error.code != 302 or require_form:
            raise RuntimeError("WEB_SETUP_FORM_UNAVAILABLE") from error
    nonce = secrets.token_hex(32)
    headers.update(
        {"Content-Type": "application/json", "Cookie": "csrf_token=" + nonce, "X-CSRF-Token": nonce}
    )
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/setup",
        method="POST",
        headers=headers,
        data=json.dumps(credentials).encode(),
    )
    try:
        with opener.open(request, timeout=30) as response:
            data = json.loads(response.read(16384))
            if (
                response.status != 201
                or data.get("status") is not True
                or not re.fullmatch("[a-f0-9]{24}", str(data.get("data", {}).get("userId", "")))
            ):
                raise RuntimeError("WEB_SETUP_CREATION_NOT_CONFIRMED")
    except urllib.error.HTTPError as error:
        if error.code == 409:
            raise SetupAlreadyCompleted("WEB_SETUP_ALREADY_COMPLETED") from error
        raise RuntimeError("WEB_SETUP_REQUEST_FAILED") from error


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("compose", type=Path)
    args = parser.parse_args()
    db.guarded_config(args.compose, dict(os.environ))
    if os.environ.get("GITHUB_REF") not in {
        "refs/heads/feat/standalone-complete-install",
        "refs/heads/feat/standalone-private-release-permit",
        "refs/heads/feat/standalone-setup-recovery",
        "refs/heads/feat/standalone-private-evidence-transport",
        "refs/heads/feat/standalone-recovery-checkpoint",
    }:
        raise RuntimeError("FIRST_ADMIN_WRONG_SOURCE_BRANCH")
    project = "qit-pr310-runtime-ci"
    sha = os.environ["SOURCE_SHA"]
    compose = ["docker", "compose", "-p", project, "-f", str(args.compose)]
    result = subprocess.run([*compose, "ps", "-q", "app"], capture_output=True, check=True, text=True)
    container = result.stdout.strip()
    if not re.fullmatch(r"[a-f0-9]{12,64}", container):
        raise RuntimeError("FIRST_ADMIN_CONTAINER_NOT_UNIQUE")
    label = (
        subprocess.check_output(
            [
                "docker",
                "inspect",
                "--format",
                '{{index .Config.Labels "com.docker.compose.project"}}',
                container,
            ]
        )
        .decode()
        .strip()
    )
    if label != project:
        raise RuntimeError("FIRST_ADMIN_PROJECT_OWNERSHIP_MISMATCH")
    credentials = {
        "name": "Installer CI Admin",
        "username": "installer-ci-" + secrets.token_hex(4),
        "email": "installer-ci-" + secrets.token_hex(4) + "@example.invalid",
        "password": secrets.token_urlsafe(32),
    }
    create_admin(39080, "lab.example.com", sha, credentials)
    print("CI_FIRST_ADMIN_STAGE=created", flush=True)
    try:
        create_admin(39080, "lab.example.com", sha, credentials, require_form=False)
    except SetupAlreadyCompleted:
        pass
    else:
        raise RuntimeError("FIRST_ADMIN_SECOND_SETUP_WAS_NOT_REJECTED")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    csrf = secrets.token_hex(32)
    headers = {
        "Host": "lab.example.com",
        "Origin": "https://lab.example.com",
        "X-Forwarded-Proto": "https",
        "Content-Type": "application/json",
        "Cookie": "csrf_token=" + csrf,
        "X-CSRF-Token": csrf,
    }
    request = urllib.request.Request(
        "http://127.0.0.1:39080/api/auth/login",
        method="POST",
        headers=headers,
        data=json.dumps(
            {"identifier": credentials["username"], "password": credentials["password"]}
        ).encode(),
    )
    with opener.open(request, timeout=30) as response:
        if response.status != 200 or json.loads(response.read(32768)).get("status") is not True:
            raise RuntimeError("FIRST_ADMIN_LOGIN_FAILED")
        jar = SimpleCookie()
        for value in response.headers.get_all("Set-Cookie", []):
            jar.load(value)
        cookie = "; ".join(name + "=" + item.value for name, item in jar.items())
    if not cookie:
        raise RuntimeError("FIRST_ADMIN_SESSION_COOKIE_MISSING")
    print("CI_FIRST_ADMIN_STAGE=logged-in", flush=True)
    credentials.clear()
    sentinel = secrets.token_hex(32)
    filename = "installer-ci-" + secrets.token_hex(8) + ".txt"
    mounts = json.loads(
        subprocess.check_output(["docker", "inspect", "--format", "{{json .Mounts}}", container])
    )
    if not any(
        m.get("Destination") == "/app/public/uploads/site" and m.get("Name") == project + "_site_uploads_data"
        for m in mounts
    ):
        raise RuntimeError("FIRST_ADMIN_UPLOAD_NAMED_VOLUME_MISSING")
    script = 'const fs=require("fs");const v=JSON.parse(fs.readFileSync(0,"utf8"));fs.writeFileSync("/app/public/uploads/site/"+v.name,v.value,{flag:"wx",mode:0o600});'
    subprocess.run(
        ["docker", "exec", "-i", container, "node", "-e", script],
        input=json.dumps({"name": filename, "value": sentinel}).encode(),
        capture_output=True,
        check=True,
    )
    subprocess.run(
        [*compose, "up", "-d", "--no-deps", "--force-recreate", "app"],
        capture_output=True,
        check=True,
        timeout=90,
    )
    replacement = subprocess.check_output([*compose, "ps", "-q", "app"]).decode().strip()
    if not re.fullmatch(r"[a-f0-9]{12,64}", replacement) or replacement == container:
        raise RuntimeError("FIRST_ADMIN_CONTAINER_WAS_NOT_RECREATED")
    label = (
        subprocess.check_output(
            [
                "docker",
                "inspect",
                "--format",
                '{{index .Config.Labels "com.docker.compose.project"}}',
                replacement,
            ]
        )
        .decode()
        .strip()
    )
    if label != project:
        raise RuntimeError("FIRST_ADMIN_REPLACEMENT_OWNERSHIP_MISMATCH")
    container = replacement
    print("CI_FIRST_ADMIN_STAGE=recreated-waiting-for-readiness", flush=True)
    for i in range(100):
        if install_session.apply_engine.ready(39080, sha):
            break
        time.sleep(3)
    else:
        raise RuntimeError("FIRST_ADMIN_RESTART_READINESS_FAILED")
    print("CI_FIRST_ADMIN_STAGE=ready-after-restart", flush=True)
    request = urllib.request.Request(
        "http://127.0.0.1:39080/api/auth/me",
        headers={"Host": "lab.example.com", "X-Forwarded-Proto": "https", "Cookie": cookie},
    )
    with opener.open(request, timeout=20) as response:
        value = json.loads(response.read(32768))
        if response.status != 200 or value.get("data", {}).get("user", {}).get("role") != "admin":
            raise RuntimeError("FIRST_ADMIN_SESSION_NOT_RETAINED")
    output = subprocess.check_output(
        [
            "docker",
            "exec",
            container,
            "node",
            "-e",
            'process.stdout.write(require("fs").readFileSync(process.argv[1]))',
            "/app/public/uploads/site/" + filename,
        ],
        timeout=20,
    )
    if hashlib.sha256(output).digest() != hashlib.sha256(sentinel.encode()).digest():
        raise RuntimeError("FIRST_ADMIN_UPLOAD_NOT_RETAINED")
    print("QUANGIT_CI_FIRST_ADMIN_LOGIN_UPLOAD_RESTART_PASS", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never emit cookies, passwords, request/response bodies or subprocess logs.
        reason = str(error) if isinstance(error, RuntimeError) else type(error).__name__
        print("CI_FIRST_ADMIN_FAILED=" + reason, file=sys.stderr)
        raise SystemExit(3)
