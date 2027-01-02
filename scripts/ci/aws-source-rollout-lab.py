#!/usr/bin/env python3
"""Exercise the real AWS source transaction on an isolated Ubuntu lab stack."""
import argparse
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
import uuid


def run(*args, data=None, timeout=180):
    return subprocess.check_output(args, input=data, stderr=subprocess.PIPE, timeout=timeout).decode().strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True)
    parser.add_argument("--sha", required=True)
    args = parser.parse_args()
    if socket.gethostname().split(".")[0] != "quangpro" or os.geteuid() != 0:
        raise RuntimeError("isolated_Ubuntu_lab_only")
    source = Path(args.source).resolve()
    if not str(source).startswith("/home/ismd5-runner/aws-source-release-"):
        raise RuntimeError("owned_lab_source_required")
    if len(args.sha) != 40 or any(c not in "0123456789abcdef" for c in args.sha):
        raise RuntimeError("exact_lab_commit_required")
    if shutil.disk_usage("/var/lib/docker").free < 8 * 1024**3:
        raise RuntimeError("lab_free_space_below_8_gib")
    project = "qitawssource" + uuid.uuid4().hex[:12]
    directory = Path(tempfile.mkdtemp(prefix="qit-aws-source-lab-", dir="/srv"))
    os.chmod(directory, 0o700)
    control = directory / "control"
    files = ["scripts/ci/aws-source-release.py", "scripts/ci/production-target-compose-guard.py",
             "scripts/ci/production-compose-template.py", "scripts/code-editor-baseline-migrate.js",
             "scripts/release-scope.php", "ops/production/aws-source-compose.json"]
    for relative in files:
        dest = control / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / relative, dest)
    spec = importlib.util.spec_from_file_location("aws_source_lab_runtime", control / files[0])
    release = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(release)
    release.APP = source
    release.COMPOSE = directory / "compose.json"
    release.STATE = directory / "state"
    release.STATE.mkdir(mode=0o700)
    release.HOST_UPDATE = directory / "helpers"
    release.HOST_UPDATE.mkdir(mode=0o700)
    # The production helper binds its policy and installed identity to fixed paths.
    # Keep the real helper check inside the disposable container.
    release.atomic(release.HOST_UPDATE / "nginx-manager.json", b'{"autoProvision":false}\n')
    release.PROJECT = project
    base_sha = "6a204aa0a300935c694afb286788cbf0982087e5"
    base_image = "sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9"
    mongo_image = release.DATA_IMAGES["mongodb"]
    redis_image = release.DATA_IMAGES["redis"]
    for image in (base_image, mongo_image, redis_image):
        run("docker", "image", "inspect", image)
    suffixes = ("mongodb_data", "mongo_config_data", "redis_data", "addons_data", "avatars_data",
                "backups_data", "custom_code_data", "site_uploads_data")
    if run("docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=" + project):
        raise RuntimeError("lab_project_collision")
    for name in suffixes:
        if run("docker", "volume", "ls", "-q", "--filter", "name=^" + project + "_" + name + "$"):
            raise RuntimeError("lab_volume_collision")
    builder = project + "-builder"
    armed = False
    try:
        run("docker", "buildx", "create", "--name", builder, "--driver", "docker-container",
            "--driver-opt", "memory=3g,cpu-quota=200000,cpu-period=100000")
        class Lab(release.Production):
            def command(self, *cmd, **kwargs):
                if cmd == ("/usr/bin/python3", str(release.HOST_UPDATE / "nginx-manager-host.py"), "--provision"):
                    cmd = (
                        "docker", "run", "--rm", "--pull", "never", "--network", "none",
                        "--user", "0:0", "--read-only", "--cap-drop", "ALL",
                        "--security-opt", "no-new-privileges", "--memory", "128m", "--pids-limit", "32",
                        "--mount", f"type=bind,source={release.HOST_UPDATE},target=/www/server/app-update,readonly",
                        "--entrypoint", "/usr/bin/python3", base_image,
                        "/www/server/app-update/nginx-manager-host.py", "--provision",
                    )
                if cmd[:2] == ("docker", "build"):
                    cmd = ("docker", "buildx", "build", "--builder", builder, "--load", *cmd[2:])
                if cmd[0] == "git":
                    output = next((c for c in cmd if c.startswith("--output=")), None)
                    if output:
                        safe = tuple(c for c in cmd if c != output)
                        contents = super().command("runuser", "-u", "ismd5-runner", "--", *safe, raw=True)
                        release.atomic(Path(output.removeprefix("--output=")), contents)
                        return ""
                    cmd = ("runuser", "-u", "ismd5-runner", "--", *cmd)
                return super().command(*cmd, **kwargs)
            def inspect_services(self):
                values = {n: json.loads(run("docker", "inspect", project + "-" + n + "-1"))[0]
                          for n in (*release.APPLICATION, *release.DATA)}
                for name, c in values.items():
                    labels = c["Config"]["Labels"]
                    if labels.get("com.docker.compose.project") != project or c["State"]["Health"]["Status"] != "healthy":
                        raise RuntimeError("lab_service_identity_or_health")
                return str(release.COMPOSE), values
            def recheck(self):
                self.verify_data()
                release.scope(self.base, json.loads(release.COMPOSE.read_text()), self.base["services"]["app"]["image"])
            def fleet(self, action):
                print("LAB_FLEET_HOOK " + action, flush=True)
                if action == "end" and getattr(self, "advance_main", False):
                    self.advance_main = False
                    raise release.Blocked("fleet_release_end_blocked:main_sha_changed")
            def restart_watch(self):
                pass
            def reserve(self):
                self.lease = uuid.uuid4().hex
            def smoke(self, sha):
                super().smoke(sha)
                if getattr(self, "inject_failure", False):
                    raise release.Blocked("injected_after_candidate_ready")
            def verify_data(self):
                m = run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval",
                        'db.getSiblingDB("ismd5").aws_source_markers.findOne({_id:"preserve"}).value')
                if m != "synthetic-persisted":
                    raise RuntimeError("lab_mongodb_marker_lost")
                r = run("docker", "exec", project + "-redis-1", "redis-cli", "GET", project + ":marker")
                if r != "synthetic-persisted":
                    raise RuntimeError("lab_redis_marker_lost")
                for path in ("public/uploads/site", "public/uploads/avatars", "public/custom", "addon-data"):
                    code = 'process.stdout.write(require("fs").readFileSync(process.argv[1],"utf8"))'
                    v = run("docker", "exec", project + "-app-1", "node", "-e", code,
                            "/app/" + path + "/aws-source-synthetic.txt")
                    if v != "synthetic-persisted":
                        raise RuntimeError("lab_upload_or_addon_marker_lost")
                if getattr(self, "states", None):
                    for name in release.DATA:
                        c = json.loads(run("docker", "inspect", project + "-" + name + "-1"))[0]
                        if c["Id"] != self.states[name]["Id"]:
                            raise RuntimeError("lab_database_recreated")
                print("LAB_DB_REDIS_UPLOADS_ADDONS_PRESERVED", flush=True)
        runtime = Lab(args.sha)
        runtime.reserve()
        image = runtime.image()  # Real archive/build/labels/platform/deploy sanity path.
        run("docker", "buildx", "rm", "--force", builder)
        env = {"APP_NAME": "AWS source release acceptance", "APP_URL": "https://aws-source.invalid",
               "HOST": "0.0.0.0", "PORT": "3000", "NODE_ENV": "production",
               "MONGO_URI": "mongodb://mongodb:27017/ismd5?replicaSet=app-rs",
               "REDIS_URL": "redis://redis:6379", "REDIS_PREFIX": project + ":",
               "JWT_SECRET": secrets.token_hex(32), "TOTP_ENCRYPTION_KEY": secrets.token_hex(32),
               "BACKUP_ENCRYPTION_KEY": secrets.token_hex(32), "CACHE_DRIVER": "redis",
               "REALTIME_DRIVER": "redis", "VPS_FLEET_PRIMARY": "false", "CLUSTER_EXPECTED_NODES": "1",
               "RATE_LIMIT_STORE": "redis", "RATE_LIMIT_FAIL_CLOSED": "false", "TRACING_ENABLED": "false"}
        def service(ref, **fields):
            return {"image": ref, "restart": "no", "networks": ["private"], "mem_limit": "768m",
                    "cpus": 1.0, "security_opt": ["no-new-privileges:true"], **fields}
        health = lambda cmd: {"test": cmd, "interval": "3s", "timeout": "5s", "retries": 30, "start_period": "10s"}
        deps = {n: {"condition": "service_healthy"} for n in release.DATA}
        config = {"name": project, "services": {
            "mongodb": service(mongo_image, command=["mongod", "--replSet", "app-rs", "--bind_ip_all",
                "--oplogSize", "128", "--wiredTigerCacheSizeGB", "0.25"],
                volumes=["mongodb_data:/data/db", "mongo_config_data:/data/configdb"],
                ulimits={"nofile": {"soft": 65536, "hard": 65536}},
                healthcheck=health(["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand({ping:1}).ok"])),
            "redis": service(redis_image, command=["redis-server", "--appendonly", "yes"],
                mem_limit="128m", volumes=["redis_data:/data"], healthcheck=health(["CMD", "redis-cli", "ping"])),
            "app": service(base_image, command=["node", "--require=/app/instrumentation.js", "server.js"],
                environment=env, profiles=["cutover"], depends_on=deps, volumes=[
                    "addons_data:/app/addon-data", "avatars_data:/app/public/uploads/avatars",
                    "site_uploads_data:/app/public/uploads/site", "custom_code_data:/app/public/custom",
                    "backups_data:/app/backups"],
                healthcheck=health(["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/api/system/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"])),
            "vps-manager": service(base_image, command=["node", "scripts/vps-fleet-worker.js"],
                environment=env, profiles=["worker"], depends_on=deps, mem_limit="256m",
                healthcheck=health(["CMD", "node", "scripts/vps-worker-health.js"]))},
            "volumes": {n: {} for n in suffixes}, "networks": {"private": {"internal": True}}}
        release.atomic(release.COMPOSE, json.dumps(config).encode())
        runtime.compose("config", "--quiet")
        armed = True
        runtime.compose("up", "-d", "--pull", "never", "mongodb", "redis")
        for _ in range(40):
            try:
                run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval", "db.adminCommand({ping:1})")
                break
            except subprocess.SubprocessError:
                time.sleep(2)
        run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval",
            'rs.initiate({_id:"app-rs",members:[{_id:0,host:"mongodb:27017"}]})')
        for _ in range(40):
            if run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval", "db.hello().isWritablePrimary") == "true":
                break
            time.sleep(1)
        runtime.checkout(base_sha)
        runtime.start("app")
        runtime.ready("app", base_sha)
        runtime.start("vps-manager")
        runtime.ready("vps-manager", base_sha)
        run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval",
            'db.getSiblingDB("ismd5").aws_source_markers.insertOne({_id:"preserve",value:"synthetic-persisted"})')
        run("docker", "exec", project + "-redis-1", "redis-cli", "SET", project + ":marker", "synthetic-persisted")
        code = 'const f=require("fs");for(const p of process.argv.slice(1))f.writeFileSync("/app/"+p+"/aws-source-synthetic.txt","synthetic-persisted")'
        run("docker", "exec", project + "-app-1", "node", "-e", code,
            "public/uploads/site", "public/uploads/avatars", "public/custom", "addon-data")
        runtime.old = base_sha
        runtime.base = copy.deepcopy(config)
        runtime.states = {n: json.loads(run("docker", "inspect", project + "-" + n + "-1"))[0]
                          for n in (*release.APPLICATION, *release.DATA)}
        for state in runtime.states.values():
            if state["HostConfig"].get("PortBindings"):
                raise RuntimeError("lab_ports_exposed")
        if not json.loads(run("docker", "network", "inspect", project + "_private"))[0]["Internal"]:
            raise RuntimeError("lab_network_not_internal")
        runtime.verify_data()
        journal = release.rollout(runtime, image, args.sha)
        runtime.verify_data()
        runtime.restore(journal)  # Real migration audit and exact-image/no-build rollback.
        runtime.verify_data()
        runtime.old = base_sha
        runtime.base = copy.deepcopy(config)
        runtime.inject_failure = True
        try:
            release.rollout(runtime, image, args.sha)
            raise RuntimeError("injected_failure_did_not_fire")
        except release.Blocked as error:
            if str(error) != "injected_after_candidate_ready":
                raise
        runtime.ready("app", base_sha)
        runtime.verify_data()
        # Late Fleet rejection *after* the real candidate passed readiness and provider smoke.
        # Keep all data markers and IDs through a second transition; never contact GitHub.
        runtime.inject_failure = False
        runtime.advance_main = True
        runtime.states = runtime.inspect_services()[1]
        runtime.base = copy.deepcopy(config)
        try:
            release.rollout(runtime, image, args.sha)
            raise RuntimeError("late_fleet_rejection_did_not_fire")
        except release.Blocked as error:
            if str(error) != "fleet_release_end_blocked:main_sha_changed":
                raise
        closed = json.loads((release.STATE / "state.json").read_bytes())
        if (closed.get("state") != "rolled_back" or closed.get("old_sha") != base_sha
                or closed.get("failure", {}).get("step") != "fleet_end"):
            raise RuntimeError("interrupted_release_receipt_mismatch")
        for name in release.DATA:
            if runtime.inspect_services()[1][name]["Id"] != closed["data_ids"][name]:
                raise RuntimeError("lab_data_replaced")
        runtime.verify_data()
        print("AWS_SOURCE_FULL_STACK_ROLLOUT_ROLLBACK_FAILURE_RECOVERY_PASS", flush=True)
    finally:
        if armed:
            subprocess.run(["docker", "compose", "-p", project, "-f", str(release.COMPOSE),
                            "--profile", "cutover", "--profile", "worker", "down", "--volumes"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
        subprocess.run(["docker", "buildx", "rm", "--force", builder],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        run("runuser", "-u", "ismd5-runner", "--", "git", "-C", str(source), "reset", "--hard", args.sha)
        if run("docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=" + project):
            raise RuntimeError("lab_container_cleanup_failed")
        if run("docker", "volume", "ls", "-q", "--filter", "label=com.docker.compose.project=" + project):
            raise RuntimeError("lab_volume_cleanup_failed")
        release.COMPOSE.unlink(missing_ok=True)
        print("AWS_SOURCE_ISOLATED_LAB_CLEANUP_PASS " + str(directory), flush=True)


if __name__ == "__main__":
    main()
