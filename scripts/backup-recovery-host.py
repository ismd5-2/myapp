#!/usr/bin/env python3
"""AWS recovery coordinator. Only root-owned, previously deployed immutable images can be activated."""
import argparse
import datetime
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

BASE = Path("/var/lib/quangit-release/backup-recovery")
ROOT = Path(__file__).resolve().parents[1]
JOB = re.compile(r"^[a-f0-9]{32}$")
TERMINAL = ("success", "rolled_back", "rejected")
def module():
    spec = importlib.util.spec_from_file_location("backup_aws_release", ROOT / "scripts/ci/aws-source-release.py")
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value
def private(path):
    st = path.lstat()
    if path.is_symlink() or st.st_uid != 0 or st.st_mode & 0o077:
        raise RuntimeError("recovery_control_ownership")
def atomic(path, value, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = path.with_name(path.name + ".tmp")
    with temporary.open("w") as stream:
        os.chmod(temporary, mode)
        json.dump(value, stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temporary, path)
    directory = os.open(path.parent, os.O_DIRECTORY)
    try: os.fsync(directory)
    finally: os.close(directory)
def install():
    release = module()
    runtime = release.Production(release.Production("").git("rev-parse", "HEAD"))
    runtime.preflight()
    # Invoked after source activation/readiness by the existing release pipeline.
    state = json.loads(runtime.command("docker", "inspect", release.PROJECT + "-app-1"))[0]
    image = state["Image"]
    release.require(state["Config"]["Labels"].get("org.opencontainers.image.revision") == runtime.sha,
                    "recovery_install_runtime_mismatch")
    backup_mount = next(x for x in state["Mounts"] if x["Destination"] == "/app/backups")
    target = BASE / "controller"
    for relative in ("scripts/backup-recovery-host.py", "scripts/backup-source-inventory.js", "scripts/ci/aws-source-release.py",
                     "scripts/ci/production-target-compose-guard.py",
                     "scripts/ci/production-compose-template.py", "ops/production/aws-source-compose.json"):
        dest = target / relative
        dest.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        shutil.copyfile(ROOT / relative, dest)
        os.chmod(dest, 0o644 if relative.endswith("backup-source-inventory.js") else 0o600)
    tools = json.loads(release.COMPOSE.read_text())
    tools["services"]["app"]["image"] = image
    atomic(BASE / "tools.json", tools)
    atomic(BASE / "config.json", {"backupRoot": backup_mount["Source"], "toolImage": image})
    unit = """[Unit]
Description=QuangIT durable backup recovery coordinator
After=docker.service
Requires=docker.service
[Service]
Type=simple
ExecStart=/usr/bin/python3 /var/lib/quangit-release/backup-recovery/controller/scripts/backup-recovery-host.py --serve
Restart=always
RestartSec=5
UMask=0077
[Install]
WantedBy=multi-user.target
"""
    Path("/etc/systemd/system/quangit-backup-recovery.service").write_text(unit)
    subprocess.run(["systemctl", "daemon-reload"], check=True)
    subprocess.run(["systemctl", "enable", "quangit-backup-recovery.service"], check=True)
    subprocess.run(["systemctl", "restart", "quangit-backup-recovery.service"], check=True)

class Driver:
    def __init__(self, release, config):
        self.release = release
        self.runtime = release.Production("")
        self.control = Path(config["backupRoot"]) / ".control"
        self.tool_image = config["toolImage"]
        owner = Path(config["backupRoot"]).stat()
        for directory in (self.control, self.control / "jobs"):
            directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            os.chown(directory, owner.st_uid, owner.st_gid)
        self.volume_owner = owner
        self.job = None
        self.journal = None
    def tools(self, action, job, rollback=""):
        r = self.release
        result = self.runtime.command("docker", "compose", "-p", r.PROJECT, "-f", str(BASE / "tools.json"),
            "--profile", "cutover", "run", "--rm", "--no-deps", "-T", "app",
            "node", "scripts/backup-recovery.js", action, job, rollback, timeout=1800)
        # Application logging may precede the single JSON result; never copy logs to journals.
        prefix = "BACKUP_RECOVERY_RESULT "
        messages = [line[len(prefix):] for line in result.splitlines() if line.startswith(prefix)]
        if len(messages) != 1: raise RuntimeError("recovery_result_missing")
        return json.loads(messages[0])
    def mark(self, job, **patch):
        self.job.update(patch)
        self.job["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        atomic(BASE / "jobs" / (job + ".json"), self.job)
        # The app reads this sanitized mirror; it is never trusted as a recovery instruction.
        atomic(self.control / "jobs" / (job + ".json"), self.job, 0o644)
    def trusted_image(self, sha):
        r = self.release
        for pointer in sorted(r.STATE.glob("*/state.json")):
            private(pointer)
            record = json.loads(pointer.read_text())
            if record.get("sha") == sha and record.get("state") == "active":
                image = record["image"]
                r.require(bool(r.IMAGE.fullmatch(image)), "recovery_image_invalid")
                info = json.loads(self.runtime.command("docker", "image", "inspect", image))[0]
                labels = info["Config"].get("Labels") or {}
                r.require(labels.get("org.opencontainers.image.revision") == sha
                    and labels.get("org.opencontainers.image.source") == "https://github.com/isbase64/myapp",
                    "recovery_image_identity")
                return image
        raise RuntimeError("previously_deployed_image_required")
    def prepare(self, job):
        r, runtime = self.release, self.runtime
        self.job = json.loads((self.control / "jobs" / (job + ".json")).read_text())
        result = self.tools("inspect", job)
        request = result["request"]
        age = time.time() - datetime.datetime.fromisoformat(request["createdAt"].replace("Z", "+00:00")).timestamp()
        r.require(0 <= age < 900,
                  "recovery_request_expired")
        current = runtime.git("rev-parse", "HEAD")
        r.require(request.get("currentSha") == current, "approved_current_release_changed")
        runtime.sha = current
        # All live Compose/data/ownership checks remain mandatory. Main drift blocks a restore.
        runtime.preflight()
        runtime.recheck()
        target = current if request["scope"] == "database" else request["targetSha"]
        image = self.trusted_image(target)
        runtime.command("php", str(r.HOST_UPDATE / "verify-release-ci.php"), target)
        if request["scope"] != "database":
            probe = ROOT / "scripts/backup-source-inventory.js"
            output = runtime.command("docker", "run", "--rm", "--network", "none", "--read-only",
                "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "256m",
                "-v", str(probe) + ":/tmp/backup-source-inventory.js:ro", image,
                "node", "/tmp/backup-source-inventory.js", timeout=300)
            inventory = json.loads(output)
            expected = result["plan"]["verification"]["result"]["sourceArchive"]["sha256"]
            r.require(inventory.get("sha256") == expected, "backup_source_image_mismatch")
        runtime.git("merge-base", "--is-ancestor", target, current)
        runtime.git("diff", "--quiet", target, current, "--", "docker-compose.yml", "deploy/mongo-init.js")
        directory = BASE / "jobs" / job
        directory.mkdir(mode=0o700, parents=True, exist_ok=False)
        old_compose = json.loads(r.COMPOSE.read_text())
        runtime.lease = "backup-recovery-" + job
        atomic(directory / "compose.before.json", old_compose)
        self.journal = {"job": job, "current": current, "target": target, "image": image,
                        "oldImages": {name: runtime.states[name]["Image"] for name in r.APPLICATION},
                        "applicationMounts": {name: runtime.states[name]["Mounts"] for name in r.APPLICATION},
                        "dataIds": {name: runtime.states[name]["Id"] for name in r.DATA},
                        "scope": request["scope"], "backupId": request["backupId"]}
        atomic(directory / "journal.json", self.journal)
        # Freeze authenticated request bytes in the root-private journal for incident review.
        atomic(directory / "request.json", json.loads((self.control / "requests" / (job + ".json")).read_text()))
        self.mark(job, status="running", progress=10, step="isolation", targetSha=target)
        return self.journal
    def transition(self, job, journal):
        r, runtime = self.release, self.runtime
        atomic(r.STATE / "state.json", {"state": "backup_recovery_required", "sha": journal["current"], "recoveryJob": job})
        self.tools("maintenance", job)
        runtime.fleet("begin")
        runtime.compose("stop", "vps-manager", "app")
        self.capture_source(job, journal["oldImages"]["app"])
        checkpoint = self.tools("checkpoint", job, journal["current"])
        journal["rollbackId"] = checkpoint["rollbackId"]
        atomic(BASE / "jobs" / job / "journal.json", journal)
        self.mark(job, rollbackId=checkpoint["rollbackId"])
        self.mark(job, status="applying", progress=35, step="database_and_files")
        self.tools("apply", job, journal["rollbackId"])
        self.mark(job, progress=65, step="code")
        runtime.checkout(journal["target"])
        runtime.activate_compose(journal["image"])
        self.migrations(journal["target"])
        runtime.start("app")
        runtime.ready("app", journal["target"])
        runtime.start("vps-manager")
        runtime.ready("vps-manager", journal["target"])
        self.verify_application(journal, journal["target"], {name: journal["image"] for name in r.APPLICATION})
        self.unchanged_data(journal)
        runtime.smoke(journal["target"])
        runtime.fleet("end")
        # The durable AWS release pointer must reflect the actual active source after recovery.
        atomic(r.STATE / "state.json", {"state": "active", "sha": journal["target"],
            "image": journal["image"], "recoveryJob": job})
        self.mark(job, status="success", progress=100, step="complete", maintenance=True)
    def capture_source(self, job, image):
        directory = self.control / "source"
        directory.mkdir(mode=0o700, exist_ok=True)
        os.chown(directory, self.volume_owner.st_uid, self.volume_owner.st_gid)
        exclusions = ("backups", "node_modules", ".git", ".env*", "public/uploads", "public/custom",
                      "addon-data", "locales/runtime", "nginx-error-pages")
        self.runtime.command("docker", "run", "--rm", "--network", "none", "--read-only",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "256m",
            "-v", str(directory) + ":/checkpoint", image, "tar", "-czf", "/checkpoint/" + job + ".tar.gz",
            *("--exclude=" + value for value in exclusions), "-C", "/app", ".", timeout=300)

    def migrations(self, sha):
        r = self.release
        entries = []
        import hashlib
        for file in self.runtime.git("ls-tree", "-r", "--name-only", sha, "migrations").splitlines():
            name = Path(file).stem
            if re.fullmatch(r"\d{8}[_-][a-zA-Z0-9_-]+", name) and file.endswith(".js"):
                raw = self.runtime.command("git", "-C", str(r.APP), "show", sha + ":" + file, raw=True)
                entries.append(name + " " + hashlib.sha256(raw).hexdigest())
        target = BASE / "migrations.target"
        target.write_text("\n".join(entries) + "\n")
        os.chmod(target, 0o644)
        self.runtime.command("docker", "compose", "-p", r.PROJECT, "-f", str(BASE / "tools.json"),
            "--profile", "cutover", "run", "--rm", "--no-deps", "-T", "-v",
            str(target) + ":/tmp/migrations.target:ro", "app", "node",
            "scripts/check-migration-rollback.js", "/tmp/migrations.target", timeout=120)
    def verify_application(self, journal, sha, images):
        r = self.release
        for name, image in images.items():
            state = json.loads(self.runtime.command("docker", "inspect", r.PROJECT + "-" + name + "-1"))[0]
            env = dict(item.split("=", 1) for item in state["Config"]["Env"])
            r.require(state["Image"] == image and env.get("RELEASE_SHA") == sha, "recovery_runtime_identity")
            r.require(sorted(state["Mounts"], key=lambda item: item["Destination"]) ==
                      sorted(journal["applicationMounts"][name], key=lambda item: item["Destination"]),
                      "recovery_application_mounts_changed")

    def unchanged_data(self, journal):
        for name, identity in journal["dataIds"].items():
            state = json.loads(self.runtime.command("docker", "inspect", self.release.PROJECT + "-" + name + "-1"))[0]
            self.release.require(state["Id"] == identity, "recovery_data_container_changed")
    def rollback(self, job, journal):
        r, runtime = self.release, self.runtime
        self.mark(job, status="rolling_back", step="rollback", progress=85)
        runtime.compose("stop", "vps-manager", "app")
        if journal.get("rollbackId"):
            saved = BASE / "jobs" / job / "request.json"
            private(saved)
            request_path = self.control / "requests" / (job + ".json")
            atomic(request_path, json.loads(saved.read_text()))
            os.chown(request_path.parent, self.volume_owner.st_uid, self.volume_owner.st_gid)
            os.chown(request_path, self.volume_owner.st_uid, self.volume_owner.st_gid)
            self.tools("rollback", job, journal["rollbackId"])
        runtime.checkout(journal["current"])
        r.atomic(r.COMPOSE, (BASE / "jobs" / job / "compose.before.json").read_bytes())
        self.migrations(journal["current"])
        runtime.start("app")
        runtime.ready("app", journal["current"])
        runtime.start("vps-manager")
        runtime.ready("vps-manager", journal["current"])
        self.verify_application(journal, journal["current"], journal["oldImages"])
        self.unchanged_data(journal)
        runtime.fleet("end")
        atomic(r.STATE / "state.json", {"state": "active", "sha": journal["current"],
            "image": journal["oldImages"]["app"], "recoveryJob": job})
        self.mark(job, status="rolled_back", progress=100, step="rollback_complete", maintenance=True)
def execute(driver, job):
    journal = None
    try:
        journal = driver.prepare(job)
        driver.transition(job, journal)
    except Exception as error:
        code = str(error) if re.fullmatch(r"[a-z_]{1,100}", str(error)) else "recovery_failed"
        if journal:
            try:
                driver.rollback(job, journal)
            except Exception:
                driver.mark(job, status="recovery_required", step="manual_recovery", error="rollback_failed")
        else:
            driver.mark(job, status="rejected", progress=100, step="preflight", error=code)

def serve(recover=None):
    os.umask(0o077)
    private(BASE / "config.json")
    config = json.loads((BASE / "config.json").read_text())
    release = module()
    driver = Driver(release, config)
    while True:
        atomic(driver.control / "host.json", {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, 0o644)
        fd = os.open("/tmp/quangit-deploy.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "r+") as lease:
            if os.fstat(lease.fileno()).st_uid != 0:
                raise RuntimeError("deployment_lock_owner")
            try:
                fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                if recover: raise RuntimeError("deployment_busy")
                time.sleep(5)
                continue
            # A crash after mutation never silently replays the restore. Require explicit host recovery.
            private_jobs = list((BASE / "jobs").glob("*.json")) if (BASE / "jobs").exists() else []
            unfinished = [p for p in private_jobs if json.loads(p.read_text()).get("status") not in TERMINAL]
            if recover:
                if not JOB.fullmatch(recover): raise RuntimeError("invalid_job")
                pointer = BASE / "jobs" / (recover + ".json")
                private(pointer)
                driver.job = json.loads(pointer.read_text())
                if driver.job.get("status") in TERMINAL: raise RuntimeError("recovery_job_already_finished")
                journal_file = BASE / "jobs" / recover / "journal.json"
                private(journal_file)
                journal = json.loads(journal_file.read_text())
                driver.rollback(recover, journal)
                return
            if unfinished:
                for pointer in unfinished:
                    job = pointer.stem
                    driver.job = json.loads(pointer.read_text())
                    driver.mark(job, status="recovery_required", step="manual_recovery")
            else:
                for pointer in sorted((driver.control / "jobs").glob("*.json")):
                    if not JOB.fullmatch(pointer.stem): continue
                    if json.loads(pointer.read_text()).get("status") == "queued":
                        execute(driver, pointer.stem)
                        break
        time.sleep(5)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--serve", action="store_true")
    parser.add_argument("--recover")
    options = parser.parse_args()
    if os.geteuid() != 0: raise RuntimeError("root_required")
    if options.install:
        fd = os.open("/tmp/quangit-deploy.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "r+") as lease:
            if os.fstat(lease.fileno()).st_uid != 0: raise RuntimeError("deployment_lock_owner")
            fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
            install()
    elif options.serve or options.recover: serve(options.recover)
    else: parser.error("choose --install, --serve or --recover")
