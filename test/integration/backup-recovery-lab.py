#!/usr/bin/env python3
"""Real isolated Docker recovery/rollback acceptance. Run only on quangpro, with a disposable worktree."""
import argparse
import copy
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

def run(*args, data=None, timeout=600):
    return subprocess.check_output(args, input=data, stderr=subprocess.PIPE, timeout=timeout).decode().strip()
def load(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True)
    args = parser.parse_args()
    if socket.gethostname() != "quangpro" or os.geteuid() != 0:
        raise RuntimeError("isolated_lab_only")
    source = Path(args.source).resolve()
    if source != Path("/srv/quangit-ci/src/backups-sl-20261112"):
        raise RuntimeError("disposable_worktree_required")
    project = "qitsl" + uuid.uuid4().hex[:10]
    directory = Path(tempfile.mkdtemp(prefix="qit-backup-recovery-lab-", dir="/srv"))
    print("LAB_DIRECTORY " + str(directory), flush=True)
    os.chmod(source / "scripts/backup-source-inventory.js", 0o644)
    host = load("backup_recovery_lab_host", source / "scripts/backup-recovery-host.py")
    release = host.module()
    release.APP = source
    release.COMPOSE = directory / "compose.json"
    release.STATE = directory / "release"
    release.STATE.mkdir(mode=0o700)
    release.PROJECT = project
    host.BASE = directory / "control"
    host.BASE.mkdir(mode=0o700)
    host.ROOT = source
    git = lambda *args: run("runuser", "-u", "quangit-ci", "--", "git", "-C", str(source), *args)
    if (source / "sl-lab-code-marker.txt").exists():
        if git("log", "-1", "--format=%s") != "test: disposable second code version": raise RuntimeError("unexpected_lab_worktree")
        git("reset", "--hard", "HEAD^")
    git("add", "--all")
    git("-c", "user.name=QuangIT", "-c", "user.email=lab@example.invalid", "commit", "--allow-empty", "-m", "test: recovery candidate mount and lifecycle fixes")
    target = git("rev-parse", "HEAD")
    build = directory / "image-a"
    build.mkdir()
    (build / "Dockerfile").write_text("FROM qit-backups-sl-lab:20261112\nENV RELEASE_SHA=" + target +
        "\nLABEL org.opencontainers.image.revision=" + target +
        "\nLABEL org.opencontainers.image.source=https://github.com/isbase64/myapp\n")
    run("docker", "build", "-t", project + ":a", str(build))
    image_a = json.loads(run("docker", "image", "inspect", project + ":a"))[0]["Id"]
    marker = source / "sl-lab-code-marker.txt"
    marker.write_text("candidate-B")
    os.chown(marker, (source / "package.json").stat().st_uid, (source / "package.json").stat().st_gid)
    git("add", marker.name)
    git("-c", "user.name=QuangIT", "-c", "user.email=lab@example.invalid", "commit", "-m", "test: disposable second code version")
    current = git("rev-parse", "HEAD")
    build_b = directory / "image-b"
    build_b.mkdir()
    shutil.copyfile(marker, build_b / marker.name)
    (build_b / "Dockerfile").write_text("FROM " + project + ":a\nENV RELEASE_SHA=" + current +
        "\nLABEL org.opencontainers.image.revision=" + current +
        "\nCOPY --chown=node:node " + marker.name + " /app/" + marker.name + "\n")
    run("docker", "build", "-t", project + ":b", str(build_b))
    image_b = json.loads(run("docker", "image", "inspect", project + ":b"))[0]["Id"]
    env = {"APP_NAME": "Backup recovery isolated lab", "APP_URL": "https://backup-lab.invalid",
        "HOST": "0.0.0.0", "PORT": "3000", "NODE_ENV": "production",
        "MONGO_URI": "mongodb://mongodb:27017/quangit?replicaSet=app-rs",
        "REDIS_URL": "redis://redis:6379", "REDIS_PREFIX": project + ":",
        "JWT_SECRET": secrets.token_hex(32), "TOTP_ENCRYPTION_KEY": secrets.token_hex(32),
        "BACKUP_ENCRYPTION_KEY": secrets.token_hex(32), "CACHE_DRIVER": "redis",
        "REALTIME_DRIVER": "redis", "VPS_FLEET_PRIMARY": "false", "CLUSTER_EXPECTED_NODES": "1",
        "RATE_LIMIT_STORE": "redis", "RATE_LIMIT_FAIL_CLOSED": "false", "TRACING_ENABLED": "false"}
    health = lambda cmd: {"test": cmd, "interval": "3s", "timeout": "5s", "retries": 30, "start_period": "10s"}
    def service(image, **extra):
        return {"image": image, "networks": ["private"], "restart": "no", "mem_limit": "768m",
            "cpus": 1, "security_opt": ["no-new-privileges:true"], **extra}
    volumes = ["mongodb_data", "mongo_config_data", "redis_data", "addons_data", "avatars_data",
        "site_uploads_data", "custom_code_data", "backups_data", "translations_data"]
    config = {"name": project, "services": {
        "mongodb": service(release.DATA_IMAGES["mongodb"], command=["mongod", "--replSet", "app-rs",
            "--bind_ip_all", "--oplogSize", "128", "--wiredTigerCacheSizeGB", "0.25"],
            volumes=["mongodb_data:/data/db", "mongo_config_data:/data/configdb"],
            ulimits={"nofile": {"soft": 65536, "hard": 65536}},
            healthcheck=health(["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand({ping:1}).ok"])),
        "redis": service(release.DATA_IMAGES["redis"], command=["redis-server", "--appendonly", "yes"],
            volumes=["redis_data:/data"], mem_limit="128m", healthcheck=health(["CMD", "redis-cli", "ping"])),
        "app": service(image_a, command=["node", "server.js"], environment=env, profiles=["cutover"],
            volumes=["addons_data:/app/addon-data", "avatars_data:/app/public/uploads/avatars",
                "site_uploads_data:/app/public/uploads/site", "custom_code_data:/app/public/custom",
                "backups_data:/app/backups", "translations_data:/app/locales/runtime"],
            healthcheck=health(["CMD", "node", "-e",
                "fetch('http://127.0.0.1:3000/api/system/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"])),
        "vps-manager": service(image_a, command=["node", "scripts/vps-fleet-worker.js"], profiles=["worker"],
            environment=env, mem_limit="256m", healthcheck=health(["CMD", "node", "scripts/vps-worker-health.js"]))},
        "volumes": {name: {} for name in volumes}, "networks": {"private": {"internal": True}}}
    host.atomic(release.COMPOSE, config)
    runtime = release.Production(target)
    armed = False
    try:
        runtime.compose("up", "-d", "--pull", "never", "mongodb", "redis")
        armed = True
        for _ in range(60):
            try:
                run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval", "db.adminCommand({ping:1})")
                break
            except subprocess.SubprocessError: time.sleep(1)
        run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval",
            'rs.initiate({_id:"app-rs",members:[{_id:0,host:"mongodb:27017"}]})')
        for _ in range(60):
            if run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval",
                "db.hello().isWritablePrimary") == "true": break
            time.sleep(1)
        runtime.start("app")
        runtime.ready("app", target)
        runtime.start("vps-manager")
        runtime.ready("vps-manager", target)
        def js(code):
            output = run("docker", "exec", "-i", project + "-app-1", "node", "-",
                data=('const m=require("mongoose");(async()=>{await m.connect(process.env.MONGO_URI);await require("./services/config").load();' +
                    code + ';await m.disconnect();process.exit(0)})().catch(e=>{console.error(e);process.exit(1)})').encode())
            return json.loads(output.splitlines()[-1])
        js('await m.connection.db.collection("slmarkers").createIndex({name:1},{unique:true});await m.connection.db.collection("slmarkers").insertOne({name:"marker",value:"A"});require("fs").writeFileSync("/app/public/uploads/site/sl-marker.txt","A");console.log("{}")')
        snapshot = js('const b=await require("./services/backup").create({pruneAfter:false});await require("./services/backupVerification").verify(b.id);console.log(JSON.stringify({id:b.id}))')["id"]
        volume = json.loads(run("docker", "volume", "inspect", project + "_backups_data"))[0]["Mountpoint"]
        control = Path(volume) / ".control"
        host.atomic(control / "host.json", {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, 0o644)
        # Root-host heartbeat mirrors must remain traversable by the application's UID.
        st = Path(volume).stat()
        os.chown(control, st.st_uid, st.st_gid)
        tools = copy.deepcopy(config)
        host.atomic(host.BASE / "tools.json", tools)
        for sha, image in ((target, image_a), (current, image_b)):
            journal_dir = release.STATE / (sha + "-lab")
            journal_dir.mkdir(mode=0o700)
            host.atomic(journal_dir / "state.json", {"state": "active", "sha": sha, "image": image})
        class LabRuntime(release.Production):
            def git(self, *args): return git(*args)
            def preflight(self):
                self.old = self.git("rev-parse", "HEAD")
                self.base = json.loads(release.COMPOSE.read_text())
                self.states = {name: json.loads(run("docker", "inspect", project + "-" + name + "-1"))[0]
                    for name in (*release.APPLICATION, *release.DATA)}
                assert all(not state["HostConfig"].get("PortBindings") for state in self.states.values())
                assert json.loads(run("docker", "network", "inspect", project + "_private"))[0]["Internal"]
            def recheck(self): pass
            def fleet(self, action): print("LAB_FLEET_HOOK " + action, flush=True)
            def command(self, *args, **kwargs):
                if args[0] == "git":
                    args = ("runuser", "-u", "quangit-ci", "--", *args)
                if args[0] == "php":
                    # This fixture has no production Fleet or GitHub secrets; those remain separate rollout gates.
                    print("LAB_EXTERNAL_GATE_BOUNDARY", flush=True)
                    return "{}"
                return super().command(*args, **kwargs)
        def restore_current_b():
            runtime.compose("stop", "app", "vps-manager")
            git("reset", "--hard", current)
            os.chmod(source / "scripts/backup-source-inventory.js", 0o644)
            host.atomic(release.COMPOSE, release.candidate(config, image_b))
            runtime.start("app"); runtime.ready("app", current)
            runtime.start("vps-manager"); runtime.ready("vps-manager", current)
            js('await m.connection.db.collection("slmarkers").updateOne({name:"marker"},{$set:{value:"B"}});require("fs").writeFileSync("/app/public/uploads/site/sl-marker.txt","B");console.log("{}")')
        restore_current_b()
        def queue():
            host.atomic(control / "host.json", {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, 0o644)
            return js('const c=require("./services/backupControl");const p=await c.plan("' + snapshot +
                '","full");console.log(JSON.stringify(await c.enqueue("' + snapshot + '","full",p.confirmation,"lab",'
                '{digest:p.digest,currentSha:p.current.releaseSha,token:p.previewToken})))')["id"]
        driver = host.Driver(release, {"backupRoot": volume, "toolImage": image_a})
        driver.runtime = LabRuntime(current)
        job = queue()
        os.chmod(source / "scripts/backup-source-inventory.js", 0o644)
        prepared = driver.prepare(job)
        driver.transition(job, prepared)
        report = json.loads((control / "jobs" / (job + ".json")).read_text())
        assert report["status"] == "success", report
        assert js('console.log(JSON.stringify({value:(await m.connection.db.collection("slmarkers").findOne({name:"marker"})).value,file:require("fs").readFileSync("/app/public/uploads/site/sl-marker.txt","utf8")}))') == {"value": "A", "file": "A"}
        assert json.loads(run("docker", "inspect", project + "-app-1"))[0]["Image"] == image_a
        print("LAB_FULL_CODE_DATABASE_NESTED_VOLUME_RECOVERY_PASS", flush=True)
        restore_current_b()
        class FailAfterReady(LabRuntime):
            def smoke(self, sha): raise RuntimeError("injected_after_candidate_ready")
        driver.runtime = FailAfterReady(current)
        second = queue()
        host.execute(driver, second)
        report = json.loads((control / "jobs" / (second + ".json")).read_text())
        assert report["status"] == "rolled_back", report
        assert js('console.log(JSON.stringify({value:(await m.connection.db.collection("slmarkers").findOne({name:"marker"})).value,file:require("fs").readFileSync("/app/public/uploads/site/sl-marker.txt","utf8")}))') == {"value": "B", "file": "B"}
        assert json.loads(run("docker", "inspect", project + "-app-1"))[0]["Image"] == image_b
        print("LAB_POST_APPLY_CODE_DATABASE_FILES_ROLLBACK_PASS", flush=True)
        restore_current_b()
        class CrashAfterData(host.Driver):
            def tools(self, action, job, rollback=""):
                result = super().tools(action, job, rollback)
                if action == "apply": raise KeyboardInterrupt("simulated_host_crash")
                return result
        crashed = CrashAfterData(release, {"backupRoot": volume, "toolImage": image_a})
        crashed.runtime = LabRuntime(current)
        third = queue()
        prepared = crashed.prepare(third)
        try:
            crashed.transition(third, prepared)
            raise RuntimeError("crash_injection_missing")
        except KeyboardInterrupt:
            pass
        recovered = host.Driver(release, {"backupRoot": volume, "toolImage": image_a})
        recovered.runtime = LabRuntime(current)
        recovered.job = json.loads((host.BASE / "jobs" / (third + ".json")).read_text())
        journal = json.loads((host.BASE / "jobs" / third / "journal.json").read_text())
        recovered.rollback(third, journal)
        assert json.loads((control / "jobs" / (third + ".json")).read_text())["status"] == "rolled_back"
        assert js('console.log(JSON.stringify({value:(await m.connection.db.collection("slmarkers").findOne({name:"marker"})).value,file:require("fs").readFileSync("/app/public/uploads/site/sl-marker.txt","utf8")}))') == {"value": "B", "file": "B"}
        assert json.loads(run("docker", "inspect", project + "-app-1"))[0]["Image"] == image_b
        print("LAB_DURABLE_JOURNAL_CRASH_RESCUE_PASS", flush=True)
        host.atomic(directory / "acceptance.json", {"success": True, "target": target, "current": current,
            "imageA": image_a, "imageB": image_b, "jobs": [job, second, third], "scope": "isolated-real-Docker-no-production-gates"})
    finally:
        if armed: runtime.compose("down", "--volumes", "--remove-orphans")
if __name__ == "__main__": main()
