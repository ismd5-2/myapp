#!/usr/bin/env python3
"""Compile a VERIFIED standalone release into a private Docker deployment plan.

Phase 3 intentionally has no --apply. It cannot install, start, stop, reload,
modify or prune any host service. Only --prepare writes a NEW staging directory.
The output is a prospective Compose configuration, NOT a certified live install.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile

from distribution import (COMMIT_RE, DistributionError, IMAGE_NAMES,
                          OCI_REF_RE, SHA_RE, reject_unsafe_target, runtime_images, selected_images)

PROJECT = "ismd5-standalone"
LEGACY_PROJECT = "quangit-standalone"
PROJECTS = (PROJECT, LEGACY_PROJECT)


def installed_project(root=Path("/")):
    """Keep existing project names, volumes and database accounts together."""
    found = [name for name in PROJECTS if os.path.lexists(root / "srv" / name)]
    if len(found) > 1:
        raise DeployPlanError("Two Standalone installation roots exist; select the original before recovery")
    return found[0] if found else PROJECT


def project_name(plan):
    name = plan.get("project", PROJECT)
    if name not in PROJECTS:
        raise DeployPlanError("Unknown Standalone project")
    return name


PORT_LO = 39080
PORT_HI = 39099
FQDN_RE = re.compile(r"^[a-z0-9.-]{1,253}$")
MAX_STAGE_FILES = 1000


class DeployPlanError(Exception):
    pass


def fqdn(value: str) -> str:
    if not FQDN_RE.fullmatch(value) or "." not in value or ".." in value:
        raise DeployPlanError("Domain must be a lowercase fully qualified hostname")
    labels = value.split(".")
    if any(not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", x) for x in labels):
        raise DeployPlanError("Invalid domain label")
    if not re.fullmatch(r"[a-z]{2,63}", labels[-1]):
        raise DeployPlanError("Invalid top-level domain")
    return value


def sha256_file(path: Path) -> str:
    dig = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            dig.update(block)
    return dig.hexdigest()


def validate_staged_release(root: Path, expected_commit: str) -> dict:
    """Verify the entire staged release *again* before reading metadata/images.

    The external ZIP SHA pin is enforced at the earlier transport stage; the
    commit pin here is an independent guard against accidental wrong releases.
    """
    if not COMMIT_RE.fullmatch(expected_commit):
        raise DeployPlanError("Full 40-character trusted --commit is required")
    if not root.is_absolute() or not root.is_dir() or root.is_symlink():
        raise DeployPlanError("--stage must be an existing absolute non-symlink directory")
    if root.resolve() != root:
        raise DeployPlanError("Staging path must not traverse symlinks")
    source = root / "release-manifest.json"
    if not source.is_file() or source.is_symlink():
        raise DeployPlanError("Staged release-manifest.json missing")
    try:
        manifest = json.loads(source.read_text(encoding="utf-8"))
    except (ValueError, UnicodeError) as exc:
        raise DeployPlanError("Invalid staged manifest") from exc
    if manifest.get("schemaVersion") != 1 or manifest.get("commit") != expected_commit:
        raise DeployPlanError("Staged release does not match trusted exact commit")
    inventory = manifest.get("files")
    if not isinstance(inventory, dict) or not inventory or len(inventory) > MAX_STAGE_FILES:
        raise DeployPlanError("Invalid staged file inventory")
    expected = {"release-manifest.json"}
    for name, meta in inventory.items():
        if not name.startswith("payload/"):
            raise DeployPlanError("Unexpected release manifest path")
        relative = name[len("payload/"):]
        parts = Path(relative).parts
        if not parts or any(x in ("", ".", "..") for x in parts) or relative.startswith("/") or "\\" in relative:
            raise DeployPlanError("Unsafe staged file entry")
        file = root / relative
        if any((root.joinpath(*parts[:i])).is_symlink() for i in range(1, len(parts) + 1)):
            raise DeployPlanError("Symlink in staged release")
        if not file.is_file() or not isinstance(meta, dict) or not SHA_RE.fullmatch(str(meta.get("sha256", ""))):
            raise DeployPlanError("Missing or malformed staged file: " + relative)
        if file.stat().st_size != meta.get("bytes") or sha256_file(file) != meta["sha256"]:
            raise DeployPlanError("Staged release checksum mismatch: " + relative)
        expected.add(relative)
    seen = set()
    for path in root.rglob("*"):
        if path.is_symlink():
            raise DeployPlanError("Staged release contains symlink")
        if path.is_file():
            seen.add(str(path.relative_to(root)))
    if seen != expected:
        raise DeployPlanError("Staged release contains undeclared files")
    registry = manifest.get("registryImages", {})
    if not isinstance(registry, dict) or set(registry) != set(IMAGE_NAMES):
        raise DeployPlanError("All three immutable OCI registry image digests are required")
    if any(not isinstance(registry[x], str) or not OCI_REF_RE.fullmatch(registry[x]) for x in IMAGE_NAMES):
        raise DeployPlanError("Invalid or mutable OCI image reference")
    try:
        runtime_images(registry, manifest.get("registryMirrors", {}))
    except DistributionError as exc:
        raise DeployPlanError("Invalid approved app mirror") from exc
    return manifest


def inspect_host(domain: str) -> dict:
    script = Path(__file__).resolve().with_name("install.sh")
    proc = subprocess.run(["bash", str(script), "--dry-run", "--mode", "docker", "--non-interactive", "--domain", domain, "--json"],
                          text=True, capture_output=True, timeout=45, check=False)
    if proc.returncode not in (0, 3):
        raise DeployPlanError("Host preflight could not run: " + (proc.stderr.strip()[:180] or "unknown error"))
    try:
        report = json.loads(proc.stdout)
    except ValueError as exc:
        raise DeployPlanError("Invalid host preflight output") from exc
    if report.get("changesApplied") is not False or report.get("mode") != "docker" or report.get("domain") != domain:
        raise DeployPlanError("Unexpected host preflight response")
    if proc.returncode or report.get("status") != "pass" or report.get("blockers"):
        raise DeployPlanError("Host preflight BLOCKED: " + "; ".join(report.get("blockers", [])))
    port = report.get("host", {}).get("appPort")
    if not str(port).isdigit() or not PORT_LO <= int(port) <= PORT_HI:
        raise DeployPlanError("Host did not provide a safe loopback application port")
    return report


def make_plan(manifest: dict, report: dict, image_selection=None, *, pusher_host=None, static_pages=False) -> dict:
    host = report["host"]
    images = selected_images(manifest, image_selection)
    return {
        "schemaVersion": 1,
        "phase": "configuration-preview-no-apply",
        "project": PROJECT,
        "release": {"version": manifest["version"], "commit": manifest["commit"],
                    "imageDigests": images,
                    **({"sourceImageDigests": manifest["registryImages"]} if images != manifest["registryImages"] else {})},
        "host": {"os": host["os"], "version": host["version"], "arch": host["arch"],
                 "aaPanel": host["aaPanel"], "nginx": host["nginx"]},
        "domain": report["domain"],
        **({"pusherHost": fqdn(pusher_host)} if pusher_host else {}),
        "appBinding": f"127.0.0.1:{host['appPort']}",
        **({"staticErrorPages": True} if static_pages else {}),
        "isolated": {"internalDatabasePorts": True, "dedicatedComposeProject": True, "fleetWorkerEnabled": False},
        "ingress": {"kind": "aaPanel-nginx-preview" if host["aaPanel"] else "system-nginx-preview" if host["nginx"] != "none" else "new-nginx-preview",
                    "tls": "pending-certificate", "writesExistingSites": False},
        "requirements": ["operator-approved Docker Engine and Compose plugin", "verified CI image digests",
                         "DNS and TLS validation", "isolated cold-start Mongo/Redis acceptance", "independent backup and restore drill",
                         "reviewed Nginx/aaPanel create-only integration"],
        "hostServicesChanged": False,
        "installationEnabled": False
    }


def nginx_preview(domain: str, port: str) -> str:
    # Domain is validated as a lower-case FQDN; this file is never installed.
    return """# REVIEW ONLY. Do not install until domain is proven unowned and TLS is configured.
# Do not modify an existing aaPanel vhost or its SSL snippets.
server {
    listen 80;
    server_name %s;
    location / {
        proxy_pass http://127.0.0.1:%s;
        proxy_pass_header X-Accel-Buffering;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 60s;
    }
}
""" % (domain, port)


def mongo_bootstrap(project=PROJECT) -> str:
    namespace = project_name({"project": project}).split("-", 1)[0]
    return """// Preview only: one-node replica set initialization, requires smoke test on a fresh isolated Docker host.
const admin = db.getSiblingDB('admin');
if (!admin.auth('root', process.env.QIT_MONGO_ROOT_PASSWORD)) throw Error('Mongo root authentication failed');
const hello = admin.hello();
if (hello.setName && hello.setName !== 'ismd5-standalone-rs') throw Error('Unexpected replica set');
try {
  const result = admin.runCommand({ replSetGetStatus: 1 });
  if (!result.ok && result.code === 94) rs.initiate({ _id: 'ismd5-standalone-rs', members: [{ _id: 0, host: 'mongodb:27017' }] });
  else if (!result.ok) throw Error('Unexpected replica-set status');
} catch (e) {
  if (e.code !== 94) throw e;
  rs.initiate({ _id: 'ismd5-standalone-rs', members: [{ _id: 0, host: 'mongodb:27017' }] });
}
for (let i=0; i<60 && !admin.hello().isWritablePrimary; i++) sleep(1000);
if (!admin.hello().isWritablePrimary) throw Error('Mongo primary not ready');
const appDb = db.getSiblingDB('ismd5');
if (!appDb.getUser('ismd5')) {
  appDb.createUser({ user: 'ismd5', pwd: process.env.QIT_MONGO_APP_PASSWORD,
                    roles: [{ role: 'readWrite', db: 'ismd5' }, { role: 'dbAdmin', db: 'ismd5' }] });
}
print('Standalone Mongo bootstrap completed');
""".replace("ismd5", namespace)


def build_compose(plan: dict) -> dict:
    images = plan["release"]["imageDigests"]
    port = plan["appBinding"].split(":")[-1]
    log = {"driver": "json-file", "options": {"max-size": "10m", "max-file": "3"}}
    project = project_name(plan)
    namespace = project.split("-", 1)[0]
    compose = {
        "name": project,
        "services": {
            "mongodb": {
                "image": images["mongodb"], "restart": "unless-stopped", "logging": log,
                "entrypoint": ["/bin/bash", "-ec"],
                "command": ["cp /run/secrets/mongo-keyfile /data/configdb/standalone-keyfile && chown mongodb:mongodb /data/configdb/standalone-keyfile && chmod 400 /data/configdb/standalone-keyfile && cp /run/secrets/mongo-root-password /run/ismd5-mongo-secrets/root-password && chown mongodb:mongodb /run/ismd5-mongo-secrets /run/ismd5-mongo-secrets/root-password && chmod 0700 /run/ismd5-mongo-secrets && chmod 0400 /run/ismd5-mongo-secrets/root-password && export MONGO_INITDB_ROOT_PASSWORD_FILE=/run/ismd5-mongo-secrets/root-password && exec docker-entrypoint.sh mongod --replSet ismd5-standalone-rs --bind_ip_all --keyFile /data/configdb/standalone-keyfile".replace("ismd5", namespace)],
                "tmpfs": ["/run/ismd5-mongo-secrets:rw,noexec,nosuid,nodev,mode=0700,size=65536".replace("ismd5", namespace)],
                "environment": {"MONGO_INITDB_ROOT_USERNAME": "root", "MONGO_INITDB_ROOT_PASSWORD_FILE": "/run/secrets/mongo-root-password"},
                "volumes": ["mongo_data:/data/db", "mongo_config:/data/configdb"],
                "secrets": ["mongo-keyfile", "mongo-root-password"],
                "networks": ["backend"], "security_opt": ["no-new-privileges:true"],
                "healthcheck": {"test": ["CMD-SHELL", "mongosh --quiet --eval 'db.adminCommand({ping:1}).ok' | grep -q '^1$'"],
                                "interval": "10s", "timeout": "5s", "retries": 12, "start_period": "30s"}
            },
            "mongo-init": {
                "image": images["mongodb"], "restart": "no", "logging": log,
                "entrypoint": ["/bin/bash", "-ec"],
                "command": ["export QIT_MONGO_ROOT_PASSWORD=\"$(cat /run/secrets/mongo-root-password)\" QIT_MONGO_APP_PASSWORD=\"$(cat /run/secrets/mongo-app-password)\"; for i in $$(seq 1 40); do if mongosh --norc --quiet --host mongodb /opt/ismd5/mongo-bootstrap.js; then exit 0; fi; sleep 2; done; exit 1".replace("ismd5", namespace)],
                "volumes": ["./mongo-bootstrap.js:/opt/ismd5/mongo-bootstrap.js:ro".replace("ismd5", namespace)],
                "secrets": ["mongo-root-password", "mongo-app-password"], "networks": ["backend"],
                "depends_on": {"mongodb": {"condition": "service_healthy"}},
                "security_opt": ["no-new-privileges:true"]
            },
            "redis": {
                "image": images["redis"], "restart": "unless-stopped", "logging": log,
                "entrypoint": ["/bin/sh", "-ec"],
                # Redis 8 conservatively skips permission repair when an ACL
                # file is present. Fresh restore volumes may be root-owned:
                # repair only their root directory before dropping privileges.
                "command": ["chown redis:redis /data && chmod 0700 /data && cp /run/secrets/redis-acl /data/standalone-redis.acl && chown redis:redis /data/standalone-redis.acl && chmod 600 /data/standalone-redis.acl && exec docker-entrypoint.sh redis-server --appendonly yes --aclfile /data/standalone-redis.acl"],
                "secrets": ["redis-acl", "redis-password"], "volumes": ["redis_data:/data"], "networks": ["backend"],
                "security_opt": ["no-new-privileges:true"],
                "healthcheck": {"test": ["CMD-SHELL", "redis-cli --no-auth-warning --user ismd5 -a \"$$(cat /run/secrets/redis-password)\" ping | grep -qx PONG".replace("ismd5", namespace)],
                                "interval": "10s", "timeout": "5s", "retries": 6}
            },
            "app": {
                "image": images["app"], "init": True, "restart": "unless-stopped", "logging": log,
                "command": ["node", "--require=/app/instrumentation.js", "server.js"],
                "env_file": ["./secrets/app.env"],
                "ports": [f"127.0.0.1:{port}:3000"],
                "volumes": ["avatars_data:/app/public/uploads/avatars", "site_uploads_data:/app/public/uploads/site",
                            "custom_data:/app/public/custom", "backups_data:/app/backups", "addons_data:/app/addon-data", "locales_data:/app/locales/runtime"],
                "networks": ["frontend", "backend"],
                "depends_on": {"mongo-init": {"condition": "service_completed_successfully"},
                               "redis": {"condition": "service_healthy"}},
                "security_opt": ["no-new-privileges:true"],
                "healthcheck": {"test": ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/system/ready',{redirect:'error',signal:AbortSignal.timeout(3000)}).then(async r=>{const d=await r.json();process.exit(r.status===200&&d.ready===true&&d.release?.releaseSha===process.env.RELEASE_SHA?0:1)}).catch(()=>process.exit(1))"],
                                "interval": "30s", "timeout": "5s", "retries": 4, "start_period": "60s"}
            }
        },
        "networks": {"frontend": {}, "backend": {"internal": True}},
        "volumes": {name: {} for name in ("mongo_data", "mongo_config", "redis_data", "avatars_data",
                                               "site_uploads_data", "custom_data", "backups_data", "addons_data", "locales_data")},
        "secrets": {
            "mongo-keyfile": {"file": "./secrets/mongo-keyfile"},
            "mongo-root-password": {"file": "./secrets/mongo-root-password"},
            "mongo-app-password": {"file": "./secrets/mongo-app-password"},
            "redis-acl": {"file": "./secrets/redis.acl"},
            "redis-password": {"file": "./secrets/redis-password"}
        }
    }

    # Only new installations opt in. Old plans must reproduce their exact signed layout.
    if "pusherHost" in plan:
        host = fqdn(plan["pusherHost"])
        if host == plan["domain"]:
            raise DeployPlanError("Pusher requires a separate host")
        app = compose["services"]["app"]
        app["environment"] = {"REALTIME_APPS_HOST": host, "QRT_MANAGED": "1"}
        app["volumes"] += [
            "realtime_control:/run/realtime",
            f"/var/lib/quangit-pusher/{project}/operator:/run/realtime-ops:ro,z"
        ]
        compose["volumes"]["realtime_control"] = {}
    if plan.get("staticErrorPages") is True:
        app = compose["services"]["app"]
        app.setdefault("environment", {})["ERROR_PAGES_STATIC_DIR"] = "/app/nginx-error-pages"
        app["volumes"].append(f"/var/lib/{project}-error-pages:/app/nginx-error-pages:rw,z")
    return compose


def generate_secrets(domain: str) -> dict[str, bytes]:
    root_password = secrets.token_urlsafe(36)
    app_password = secrets.token_urlsafe(36)
    redis_password = secrets.token_urlsafe(36)
    redis_hash = hashlib.sha256(redis_password.encode()).hexdigest()
    # URL-safe secrets need no percent escaping in Mongo/Redis URLs.
    app_env = {
        "NODE_ENV": "production", "HOST": "0.0.0.0", "PORT": "3000", "APP_NAME": "ISMD5",
        "APP_URL": "https://" + domain, "TRUST_PROXY": "1", "VPS_FLEET_PRIMARY": "false",
        "CLUSTER_EXPECTED_NODES": "1", "CACHE_DRIVER": "redis", "REALTIME_DRIVER": "redis",
        "RATE_LIMIT_STORE": "redis", "RATE_LIMIT_FAIL_CLOSED": "true",
        "MONGO_URI": f"mongodb://ismd5:{app_password}@mongodb:27017/ismd5?authSource=ismd5&replicaSet=ismd5-standalone-rs",
        "REDIS_URL": f"redis://ismd5:{redis_password}@redis:6379",
        "REDIS_PREFIX": "ismd5-standalone", "JWT_SECRET": secrets.token_urlsafe(48),
        "TOTP_ENCRYPTION_KEY": secrets.token_hex(32)
    }
    return {
        "secrets/app.env": ("\n".join(k + "=" + v for k, v in app_env.items()) + "\n").encode(),
        "secrets/mongo-root-password": root_password.encode(),
        "secrets/mongo-app-password": app_password.encode(),
        "secrets/mongo-keyfile": base64.b64encode(secrets.token_bytes(96)),
        "secrets/redis-password": redis_password.encode(),
        "secrets/redis.acl": f"user default off\nuser ismd5 on #{redis_hash} ~* resetchannels &ismd5-standalone:realtime:cluster +@all\n".encode()
    }


def prepare(plan: dict, output: Path) -> None:
    reject_unsafe_target(output)
    if output.parent.stat().st_mode & 0o002:
        raise DeployPlanError("World-writable parent directory is not permitted")
    with tempfile.TemporaryDirectory(prefix=".ismd5-compose-", dir=output.parent) as temp:
        work = Path(temp) / "payload"
        work.mkdir(mode=0o700)
        contents = {
            "compose.json": (json.dumps(build_compose(plan), sort_keys=True, indent=2) + "\n").encode(),
            "plan.json": (json.dumps(plan, sort_keys=True, indent=2) + "\n").encode(),
            "mongo-bootstrap.js": mongo_bootstrap().encode(),
            "nginx/review-only.conf": nginx_preview(plan["domain"], plan["appBinding"].split(":")[-1]).encode(),
            "ROLLBACK.txt": ("NO AUTOMATED ROLLBACK IS PROVIDED. This is a staging preview only.\n"
                             "Never delete named Mongo/Redis/runtime volumes on rollback.\n"
                             "Before any real install, back up the database and runtime state, verify restore,\n"
                             "record owned resources and ensure a compatible app/schema image is retained.\n").encode(),
            **generate_secrets(plan["domain"])
        }
        for name, payload in contents.items():
            file = work / name
            file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            with file.open("xb") as out:
                out.write(payload)
            file.chmod(0o600)
        reject_unsafe_target(output)
        work.rename(output)


def main() -> int:
    parser = argparse.ArgumentParser(description="Application standalone Docker deployment configuration preview; NO APPLY")
    parser.add_argument("--stage", type=Path, required=True, help="Earlier verified release staging directory")
    parser.add_argument("--commit", required=True, help="Independently trusted exact 40-character release commit")
    parser.add_argument("--domain", required=True)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--dry-run", action="store_true")
    action.add_argument("--prepare", action="store_true")
    parser.add_argument("--output", type=Path, help="New private output directory, with --prepare only")
    args = parser.parse_args()
    try:
        domain = fqdn(args.domain)
        if args.prepare != (args.output is not None):
            raise DeployPlanError("--prepare requires --output; --dry-run forbids --output")
        manifest = validate_staged_release(args.stage, args.commit)
        report = inspect_host(domain)
        plan = make_plan(manifest, report)
        if args.prepare:
            prepare(plan, args.output)
        result = {**plan, "prepared": args.prepare,
                  "preparedPath": str(args.output) if args.prepare else None}
        print(json.dumps(result, sort_keys=True))
        return 0
    except (DeployPlanError, DistributionError, OSError, subprocess.TimeoutExpired, KeyError, TypeError) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
