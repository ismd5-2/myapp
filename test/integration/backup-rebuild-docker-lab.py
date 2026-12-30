#!/usr/bin/env python3
"""Disposable GitHub-hosted Docker lab for the pruned-image recovery path.

The app, MongoDB, Redis and volumes are real and isolated. Production GitHub CI,
Fleet, provider smoke and systemd are deliberately substituted: this is not a
production deployment or evidence that those external gates passed.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import copy
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import time
import uuid
from unittest import mock


def run(*args, data=None, timeout=900):
    result = subprocess.run(args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode:
        raise RuntimeError("lab_command_failed:" + Path(args[0]).name + "\n" + result.stderr.decode(errors="replace")[-4000:])
    return result.stdout.decode().strip()


@contextmanager
def timed(kind, name):
    """Report only fixed lab labels and monotonic durations, including on injected failures."""
    start = time.monotonic()
    try:
        yield
    finally:
        elapsed = round((time.monotonic() - start) * 1000)
        print(f"LAB_TIMING {kind}={name} ms={elapsed}", flush=True)


def prepare_images(build_releases):
    # A and B share the Git checkout and must build in order. The data images
    # are independent. Join both pulls before starting any Compose services.
    def pull(image):
        with timed("setup", "pull_" + image.split(":")[0]):
            run("docker", "pull", image)

    with ThreadPoolExecutor(max_workers=2) as pool:
        pulls = [pool.submit(pull, image) for image in ("mongo:7.0.45", "redis:7-alpine")]
        releases = build_releases()
        for future in pulls:
            future.result()
        return releases


def run_scenarios(cases, new_driver):
    completed = []
    for case in cases:
        # Preserve the real volumes and journal, but never share an injected
        # failure or a previous driver's in-memory snapshot state.
        with timed("scenario", case.__name__):
            case(new_driver())
        completed.append(case.__name__)
    return ",".join(completed)


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def require_disposable_runner():
    production = Path("/www/wwwroot/quangit.pro")
    if (os.geteuid() != 0 or os.environ.get("GITHUB_ACTIONS") != "true"
            or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or os.environ.get("ISMD5_RECOVERY_DOCKER_LAB") != "1"
            or production.exists() or production.is_symlink()):
        raise RuntimeError("disposable_github_hosted_lab_required")


def provision_runner_disk():
    """Free only the unused Android NDK on this disposable GitHub runner."""
    require_disposable_runner()
    ndk = Path("/usr/local/lib/android/sdk/ndk")
    docker = Path("/var/lib/docker")
    required = 16 * 1024**3  # the production 8 GiB floor plus lab build/snapshot headroom
    free = shutil.disk_usage(docker).free
    if free < required:
        if ndk.is_symlink():
            raise RuntimeError("lab_runner_ndk_path_unsafe")
        if ndk.exists():
            if ndk.resolve(strict=True) != ndk:
                raise RuntimeError("lab_runner_ndk_path_unsafe")
            if ndk.stat().st_dev == docker.stat().st_dev:
                # Fixed absolute path; GNU rm does not follow symlinks and must
                # not cross a nested filesystem. No repo or Docker data is removed.
                run("rm", "-rf", "--one-file-system", "--", "/usr/local/lib/android/sdk/ndk", timeout=300)
                if ndk.exists() or ndk.is_symlink():
                    raise RuntimeError("lab_runner_ndk_cleanup_failed")
                print("LAB_RUNNER_UNUSED_NDK_REMOVED", flush=True)
        free = shutil.disk_usage(docker).free
    print("LAB_RUNNER_CAPACITY free=" + str(free) + " required=" + str(required), flush=True)
    if free < required:
        raise RuntimeError("lab_runner_capacity_insufficient")


def lab_job_diagnostic(state, diagnostic):
    """Report only allowlisted coordinator fields from a disposable job."""
    states = {"queued", "preflight", "running", "applying", "success", "rejected", "rolling_back",
              "rolled_back", "recovery_required"}
    steps = {"preflight", "isolation", "database_and_files", "code", "complete", "rollback",
             "rollback_complete", "manual_recovery"}
    codes = {"recovery_snapshot_capacity", "recovery_snapshot_invalid", "recovery_snapshot_required",
             "recovery_action_failed", "recovery_failed", "recovery_verification_failed", "checkpoint_invalid",
             "command_failed:docker", "backup_source_image_mismatch", "migration_schema_newer_than_source",
             "migration_checksum_drift", "migration_recovery_required", "migration_check_failed"}
    def allowed(value, choices):
        if value is None: return None
        return value if isinstance(value, str) and value in choices else "other"
    state = state if isinstance(state, dict) else {}
    diagnostic = diagnostic if isinstance(diagnostic, dict) else {}
    return {"status": allowed(state.get("status"), states), "step": allowed(state.get("step"), steps),
            "error": allowed(state.get("error"), codes), "hasRollback": bool(state.get("rollbackId")),
            "diagnostic": {"code": allowed(diagnostic.get("code"), codes),
                           "step": allowed(diagnostic.get("step"), steps),
                           "rollback": allowed(diagnostic.get("rollback"), codes)}}


def lab_command_diagnostic(args, cause):
    """Classify a disposable failure without publishing arguments, data or secrets."""
    actions = {"protocol", "dispatch-policy", "inspect", "verify-snapshot", "checkpoint", "verify-checkpoint",
               "maintenance", "apply", "rollback", "verified-data"}
    codes = {"recovery_action_failed", "checkpoint_invalid", "recovery_checkpoint_snapshot_required",
             "recovery_snapshot_required", "recovery_verification_failed", "recovery_preflight_blocked",
             "rollback_invalid", "backup_changed", "invalid_recovery_action"}
    action = None
    if "scripts/backup-recovery.js" in args:
        index = args.index("scripts/backup-recovery.js") + 1
        if index < len(args) and args[index] in actions:
            action = args[index]
    def text(value):
        if isinstance(value, bytes):
            return value.decode(errors="replace")
        return value if isinstance(value, str) else ""
    output = text(getattr(cause, "stdout", None)) + "\n" + text(getattr(cause, "stderr", None))
    found = sorted(code for code in codes if re.search(r"\b" + re.escape(code) + r"\b", output))
    lowered = output.lower()
    categories = [name for name, phrase in (
        ("no_space", "no space left on device"), ("permission_denied", "permission denied"),
        ("daemon_unavailable", "cannot connect to the docker daemon"), ("image_missing", "no such image"),
        ("container_oom", "oomkilled"), ("container_not_running", "is not running"),
        ("network_error", "network not found"), ("resource_busy", "resource is busy")) if phrase in lowered]
    operation = None
    if args and args[0] == "docker" and len(args) > 1:
        if args[1] == "compose":
            operation = next((word for word in args[2:] if word in {"run", "stop", "start", "up", "down"}), None)
        elif args[1] in {"run", "exec", "inspect", "image", "network", "volume"}:
            operation = args[1]
    result = {"command": "docker" if args and args[0] == "docker" else "other", "operation": operation,
              "action": action, "exit": getattr(cause, "returncode", None),
              "timeout": isinstance(cause, subprocess.TimeoutExpired), "codes": found, "categories": categories}
    # Only accept the lab preloader's fixed schema and allowlisted values.
    # Never surface paths, raw exception text, archive data or credentials.
    stages = {"read_request", "verify_source", "create_checkpoint", "digest", "snapshot_footprint",
              "verify_input", "restore_database", "restore_runtime"}
    errors = {"gzip_truncated", "gzip_corrupt", "stream_incomplete", "no_space", "not_found", "io_error",
              "access_denied", "resource_exhausted", "network_error", "mongo_server", "mongo_connection",
              "backup_busy", "backup_capacity", "other"}
    details, captures = [], []
    for line in output.splitlines():
        if line.startswith("LAB_CHECKPOINT_DIAGNOSTIC "):
            try:
                value = json.loads(line.removeprefix("LAB_CHECKPOINT_DIAGNOSTIC "))
                size, status = value.get("bytes"), value.get("gzip_status")
                if (set(value) == {"stage", "code", "bytes", "gzip_status"} and value["stage"] in stages
                        and value["code"] in errors and (size is None or type(size) is int and 0 <= size < 2**53)
                        and (status is None or type(status) is int and -1 <= status <= 255)):
                    details.append(value)
            except (TypeError, ValueError, AttributeError):
                pass
        match = re.fullmatch(r"LAB_CAPTURE_DIAGNOSTIC (source|files) bytes=(\d{1,16}) gzip_status=(-?\d{1,3})", line)
        if match and int(match[2]) < 2**53 and -1 <= int(match[3]) <= 255:
            captures.append({"archive": match[1], "bytes": int(match[2]), "gzip_status": int(match[3])})
    if details: result["apply" if action == "apply" else "checkpoint"] = details[-4:]
    if captures: result["captures"] = captures[-4:]
    return result



def lab_mongo_state(project):
    """Report only bounded Docker state for the disposable lab database.

    A driver selection error doesn't identify why Mongo stopped responding.
    Inspect before cleanup without copying its environment, logs or error text.
    """
    try:
        raw = run("docker", "inspect", "--format", "{{json .State}}", project + "-mongodb-1", timeout=10)
        state = json.loads(raw)
        if not isinstance(state, dict):
            return {"available": False}
        health = state.get("Health")
        status = health.get("Status") if isinstance(health, dict) else None
        exit_code = state.get("ExitCode")
        return {
            "available": True,
            "running": state.get("Running") is True,
            "oomKilled": state.get("OOMKilled") is True,
            "exitCode": exit_code if type(exit_code) is int and 0 <= exit_code <= 255 else None,
            "health": status if status in ("starting", "healthy", "unhealthy") else None,
        }
    except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired):
        return {"available": False}

def lab_capture_diagnostics_script():
    """Inspect failed private capture archives before normal cleanup, without logging paths or bytes."""
    return (
        r'(function(){const f=require("fs"),a=require("fs/promises"),p=require("path"),c=require("child_process");'
        r'const remove=a.rm.bind(a);a.rm=async function(target,...args){const value=typeof target==="string"?target:"";'
        r'const base=p.basename(value),parent=p.basename(p.dirname(value));let dir="";'
        r'if(/^\.capture-[a-f0-9-]{36}$/.test(base))dir=value;'
        r'else if(/^\.capture-[a-f0-9-]{36}$/.test(parent))dir=p.dirname(value);'
        r'if(dir)for(const n of ["source","files"]){try{const file=p.join(dir,n+".tar.gz"),size=f.statSync(file).size;'
        r'const result=c.spawnSync("gzip",["-t",file],{timeout:20000});'
        r'console.error("LAB_CAPTURE_DIAGNOSTIC "+n+" bytes="+size+" gzip_status="+(result.status??-1))}catch(_){}}'
        r'return remove(target,...args)}})();')


def lab_checkpoint_diagnostics_script():
    """Observe checkpoint and apply failures only in this lab; rethrow the original error."""
    return lab_capture_diagnostics_script() + r'''
(function () {
  const fs = require("fs"), path = require("path"), child = require("child_process");
  const backup = require(path.join(process.cwd(), "services/backup"));
  const control = require(path.join(process.cwd(), "services/backupControl"));
  const codes = {
    Z_BUF_ERROR: "gzip_truncated", Z_DATA_ERROR: "gzip_corrupt", ERR_STREAM_PREMATURE_CLOSE: "stream_incomplete",
    ENOSPC: "no_space", ENOENT: "not_found", EIO: "io_error", EACCES: "access_denied", EPERM: "access_denied",
    EMFILE: "resource_exhausted", ENFILE: "resource_exhausted", ENOMEM: "resource_exhausted",
    ECONNRESET: "network_error", ETIMEDOUT: "network_error", EPIPE: "network_error"
  };
  function classify(error) {
    if (codes[error && error.code]) return codes[error.code];
    if (error && error.i18nKey === "admin.backup_busy") return "backup_busy";
    if (error && ["admin.backup_capacity", "admin.backup_database_capacity_unknown"].includes(error.i18nKey))
      return "backup_capacity";
    if (error && error.name === "MongoServerError") return "mongo_server";
    if (error && ["MongoNetworkError", "MongoServerSelectionError", "MongooseServerSelectionError"].includes(error.name))
      return "mongo_connection";
    return "other";
  }
  function wrap(object, name, stage, fileFor) {
    const original = object[name];
    object[name] = async function (...args) {
      try { return await original.apply(this, args); }
      catch (error) {
        let bytes = null, status = null;
        const file = fileFor(args);
        if (typeof file === "string") {
          try {
            const stat = fs.statSync(file);
            if (stat.isFile()) {
              bytes = stat.size;
              const probe = child.spawnSync("gzip", ["-t", file], { timeout: 20000 });
              status = probe.status === null ? -1 : probe.status;
            }
          } catch (_) {}
        }
        console.error("LAB_CHECKPOINT_DIAGNOSTIC " + JSON.stringify({
          stage: typeof stage === "function" ? stage(args) : stage, code: classify(error), bytes, gzip_status: status
        }));
        throw error;
      }
    };
  }
  if (process.argv[2] === "apply") {
    wrap(require(path.join(process.cwd(), "services/backupVerification")), "verify", "verify_input", () => null);
    wrap(backup, "restore", args => args[2]?.files ? "restore_runtime" : "restore_database", () => null);
  }
  wrap(control, "readRequest", "read_request", () => null);
  wrap(backup, "verifyArchive", "verify_source", args => args[0]);
  wrap(backup, "create", "create_checkpoint", args => args[0] && args[0].sourceArchive);
  wrap(control, "digest", "digest", () => null);
  wrap(backup, "snapshotFootprint", "snapshot_footprint", () => null);
})();
'''


def main():
    # Apart from its own temporary files and random Compose project, the lab
    # deletes only the hosted runner's unused, fixed-path Android NDK. Never
    # run it on a persistent runner or a production host.
    require_disposable_runner()
    source = Path(os.environ["GITHUB_WORKSPACE"]).resolve()
    expected = os.environ["LAB_SHA"]
    if run("git", "-C", str(source), "rev-parse", "HEAD") != expected:
        raise RuntimeError("lab_checkout_sha_mismatch")
    group = os.environ.get("LAB_GROUP")
    if group not in ("scoped", "rollback", "full"):
        raise RuntimeError("invalid_lab_group")
    print("LAB_GROUP " + group, flush=True)
    provision_runner_disk()
    os.environ["UPDATE_GITHUB_REPOSITORY"] = "sample-lab/widget"
    project = "qitrecovery" + uuid.uuid4().hex[:12]
    directory = Path(tempfile.mkdtemp(prefix="ismd5-recovery-lab-", dir="/var/lib"))
    os.chmod(directory, 0o700)
    clone = directory / "source"
    host = load("recovery_lab_host", source / "scripts/backup-recovery-host.py")
    release = host.module()
    release.APP = clone
    release.COMPOSE = directory / "compose.json"
    release.STATE = directory / "release"
    release.STATE.mkdir(mode=0o700)
    release.PROJECT = project
    host.ROOT = clone
    host.BASE = directory / "control"
    host.BASE.mkdir(mode=0o700)
    host.SYSTEMD_UNIT = directory / "recovery.service"
    preload = directory / "checkpoint-diagnostics.cjs"
    preload.write_text(lab_checkpoint_diagnostics_script())
    os.chmod(preload, 0o644)
    # Observe the real capacity guard without changing its reserve or behavior.
    # This makes a hosted failure diagnosable when Actions logs are unavailable.
    real_freeze = host.freeze_backup
    def observed_freeze(root, uid, gid, backup_id, destination, manifest):
        parent = Path(destination).parent
        free = shutil.disk_usage(parent).free
        try:
            shared = parent.stat().st_dev == Path("/var/lib/docker").stat().st_dev
        except FileNotFoundError:
            shared = False
        reserve = 8 * 1024**3 if shared else 512 * 1024**2
        print("LAB_FREEZE_CAPACITY " + Path(destination).name + " free=" + str(free) +
              " input=" + str(manifest.get("bytes") if isinstance(manifest, dict) else "invalid") +
              " reserve=" + str(reserve) + " shared_docker_fs=" + str(shared).lower(), flush=True)
        return real_freeze(root, uid, gid, backup_id, destination, manifest)
    host.freeze_backup = observed_freeze
    tags = []
    command_failures = []
    armed = False

    def git(*args):
        return run("git", "-C", str(clone), *args)

    def build(sha, suffix):
        context = directory / ("context-" + suffix)
        context.mkdir(mode=0o700)
        archive = directory / ("context-" + suffix + ".tar")
        git("archive", "--format=tar", "--output=" + str(archive), sha)
        run("tar", "-xf", str(archive), "-C", str(context))
        tag = project + ":" + suffix
        tags.append(tag)
        run("docker", "build", "--build-arg", "RELEASE_SHA=" + sha,
            "--label", "org.opencontainers.image.revision=" + sha,
            "--label", "org.opencontainers.image.source=https://github.com/sample-lab/widget",
            "--label", "io.ismd5.lab=" + project + "-" + suffix, "-t", tag, str(context), timeout=1800)
        shutil.rmtree(context)
        archive.unlink()
        return json.loads(run("docker", "image", "inspect", tag))[0]["Id"]

    def build_releases():
        with timed("setup", "build_a"):
            image_a = build(target, "a")
        (clone / "recovery-lab-marker.txt").write_text("current disposable release\n")
        git("add", "recovery-lab-marker.txt")
        git("-c", "user.name=Recovery Lab", "-c", "user.email=lab@example.invalid",
            "commit", "-qm", "Synthetic current release for isolated recovery")
        current = git("rev-parse", "HEAD")
        with timed("setup", "build_b"):
            image_b = build(current, "b")
        if image_a == image_b:
            raise RuntimeError("lab_images_not_distinct")
        return image_a, current, image_b

    try:
        # A detached disposable clone is never pushed and never touches the
        # session branch's checkout, users, volumes or credentials.
        run("git", "clone", "--shared", "--no-checkout", str(source), str(clone))
        git("checkout", "--detach", expected)
        target = git("rev-parse", "HEAD")
        with timed("setup", "images"):
            image_a, current, image_b = prepare_images(build_releases)

        env = {"APP_NAME": "Recovery isolated lab", "APP_URL": "https://recovery-lab.invalid",
            "HOST": "0.0.0.0", "PORT": "3000", "NODE_ENV": "production",
            "MONGO_URI": "mongodb://mongodb:27017/ismd5?replicaSet=app-rs",
            "REDIS_URL": "redis://redis:6379", "REDIS_PREFIX": project + ":",
            "JWT_SECRET": secrets.token_hex(32), "TOTP_ENCRYPTION_KEY": secrets.token_hex(32),
            "BACKUP_ENCRYPTION_KEY": secrets.token_hex(32), "CACHE_DRIVER": "redis",
            "REALTIME_DRIVER": "redis", "VPS_FLEET_PRIMARY": "false", "CLUSTER_EXPECTED_NODES": "1",
            "UPDATE_SSH_ENABLED": "false", "RATE_LIMIT_STORE": "redis",
            "RATE_LIMIT_FAIL_CLOSED": "false", "TRACING_ENABLED": "false"}
        health = lambda cmd: {"test": cmd, "interval": "3s", "timeout": "5s", "retries": 40, "start_period": "10s"}
        def service(image, **fields):
            return {"image": image, "networks": ["private"], "restart": "no", "mem_limit": "768m",
                    "cpus": 1.0, "security_opt": ["no-new-privileges:true"], **fields}
        volumes = ("mongodb_data", "mongo_config_data", "redis_data", "addons_data", "avatars_data",
                   "site_uploads_data", "custom_code_data", "backups_data", "translations_data")
        config = {"name": project, "services": {
            "mongodb": service("mongo:7.0.45", command=["mongod", "--replSet", "app-rs", "--bind_ip_all",
                "--oplogSize", "128", "--wiredTigerCacheSizeGB", "0.25"],
                # The growing collection/index restore and checkpoint verification
                # require memory beyond WiredTiger's 256 MiB cache. Keep a bounded
                # isolated ceiling with index-build headroom and the production FD
                # limit; never restart a failed database to hide a failed scenario.
                mem_limit="1536m", ulimits={"nofile": {"soft": 65536, "hard": 65536}},
                volumes=["mongodb_data:/data/db", "mongo_config_data:/data/configdb"],
                healthcheck=health(["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand({ping:1}).ok"])),
            "redis": service("redis:7-alpine", command=["redis-server", "--appendonly", "yes"],
                mem_limit="128m", volumes=["redis_data:/data"], healthcheck=health(["CMD", "redis-cli", "ping"])),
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

        class LabRuntime(release.Production):
            def preflight(self):
                self.old = self.git("rev-parse", "HEAD")
                release.require(self.sha == self.old, "lab_current_sha_mismatch")
                self.base = json.loads(release.COMPOSE.read_text())
                self.states = {name: json.loads(run("docker", "inspect", project + "-" + name + "-1"))[0]
                               for name in (*release.APPLICATION, *release.DATA)}
                release.require(all(not state["HostConfig"].get("PortBindings") for state in self.states.values()),
                                "lab_port_exposed")
                network = json.loads(run("docker", "network", "inspect", project + "_private"))[0]
                release.require(network["Internal"], "lab_network_not_internal")
            def recheck(self):
                release.require(self.git("rev-parse", "HEAD") == self.old, "lab_current_sha_changed")
                for name, state in self.states.items():
                    now = json.loads(run("docker", "inspect", project + "-" + name + "-1"))[0]
                    release.require(now["Id"] == state["Id"], "lab_runtime_changed")
            def fleet(self, action):
                print("LAB_ONLY_FLEET_GATE_SUBSTITUTED " + action, flush=True)
            def smoke(self, sha):
                print("LAB_ONLY_PROVIDER_SMOKE_SUBSTITUTED " + sha, flush=True)
            def command(self, *args, **kwargs):
                if args[0] == "php":
                    print("LAB_ONLY_GITHUB_CI_GATE_SUBSTITUTED", flush=True)
                    return "{}"
                if args[:2] == ("docker", "compose") and "scripts/backup-recovery.js" in args:
                    index = args.index("scripts/backup-recovery.js")
                    if index + 1 < len(args) and args[index + 1] in ("checkpoint", "apply"):
                        if args[index - 2:index] != ("app", "node"):
                            raise RuntimeError("lab_checkpoint_command_invalid")
                        # Lab-only instrumentation observes and rethrows errors;
                        # the real pinned tool, checkpoint and guards still run.
                        args = (*args[:index - 2], "-v", str(preload) + ":/tmp/lab-checkpoint-diagnostics.cjs:ro",
                                "-e", "NODE_OPTIONS=--require=/tmp/lab-checkpoint-diagnostics.cjs", *args[index - 2:])
                try:
                    return super().command(*args, **kwargs)
                except release.Blocked as error:
                    diagnostic = lab_command_diagnostic(args, error.__cause__)
                    command_failures.append(diagnostic)
                    print("LAB_COMMAND_FAILURE " + json.dumps(diagnostic, sort_keys=True), flush=True)
                    if diagnostic["action"] in ("apply", "rollback", "checkpoint", "verify-checkpoint"):
                        print("LAB_MONGO_STATE " + json.dumps(lab_mongo_state(project), sort_keys=True), flush=True)
                    raise

        runtime = LabRuntime(target)
        armed = True
        with timed("setup", "start_services"):
            runtime.compose("up", "-d", "--pull", "never", "mongodb", "redis")
            for _ in range(90):
                try:
                    run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval", "db.adminCommand({ping:1})")
                    break
                except RuntimeError:
                    time.sleep(1)
            else:
                raise RuntimeError("lab_mongodb_not_started")
            run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval",
                'rs.initiate({_id:"app-rs",members:[{_id:0,host:"mongodb:27017"}]})')
            for _ in range(90):
                if run("docker", "exec", project + "-mongodb-1", "mongosh", "--quiet", "--eval",
                       "db.hello().isWritablePrimary") == "true":
                    break
                time.sleep(1)
            else:
                raise RuntimeError("lab_mongodb_not_primary")
            git("checkout", "--detach", target)
            runtime.start("app"); runtime.ready("app", target)
            runtime.start("vps-manager"); runtime.ready("vps-manager", target)

        def js(code):
            script = ('const m=require("mongoose");' + lab_capture_diagnostics_script() +
                      '(async()=>{await m.connect(process.env.MONGO_URI);'
                      'await require("./services/config").load();' + code +
                      ';await m.disconnect();process.exit(0)})().catch(e=>{console.error(e);process.exit(1)})')
            output = run("docker", "exec", "-i", project + "-app-1", "node", "-", data=script.encode())
            return json.loads(output.splitlines()[-1])

        js('await m.connection.db.collection("labmarkers").insertOne({_id:"marker",value:"A"});'
           'require("fs").writeFileSync("/app/public/uploads/site/recovery-marker.txt","A");console.log("{}")')
        run("docker", "exec", project + "-redis-1", "redis-cli", "SET", project + ":marker", "preserved")
        verify_with_diagnostics = (
            'let v;try{v=await require("./services/backupVerification").verify(b.id)}catch(e){'
            'const fs=require("fs"),p=require("path"),cp=require("child_process");'
            'for(const n of ["source","files"]){try{const f=p.join(api.BACKUP_ROOT,b.id,n+".tar.gz");'
            'const size=fs.statSync(f).size;const g=cp.spawnSync("gzip",["-t",f]);'
            'console.error("LAB_ARCHIVE_DIAGNOSTIC "+n+" bytes="+size+" gzip_status="+g.status)'
            '}catch(_){console.error("LAB_ARCHIVE_DIAGNOSTIC "+n+" unavailable")}}throw e};')
        with timed("setup", "verified_snapshot"):
            # Git's archive has the same global commit PAX record and repository
            # wrapper as GitHub codeload, including files excluded from the image.
            # Use the normalized point for the later real pruned-image rebuild, so
            # the host's independent Git and image inventory checks must also pass.
            github_archive = directory / "github-source.tar.gz"
            git("archive", "--format=tar.gz", "--prefix=widget-" + target + "/",
                "--output=" + str(github_archive), target)
            run("docker", "cp", str(github_archive), project + "-app-1:/tmp/lab-github-source.tar.gz")
            snapshot = js('const fs=require("fs"),p=require("path"),api=require("./services/backup");'
                'const stage=fs.mkdtempSync(p.join(api.BACKUP_ROOT,".source-lab-"));let b;'
                'try{const f=p.join(stage,"download.tar.gz");fs.copyFileSync("/tmp/lab-github-source.tar.gz",f);'
                'const digest=await api.checksumFile(f);const n=await require("./services/backupGitHubSource").normalize('
                '{archive:f,sha256:digest,expectedGitCommit:process.env.RELEASE_SHA});'
                'b=await api.create({pruneAfter:false,sourceArchive:n.archive,sourceArchiveSha256:n.sha256})'
                '}finally{fs.rmSync(stage,{recursive:true,force:true})};' +
                verify_with_diagnostics + 'console.log(JSON.stringify({id:b.id,verified:v.success}))')
            run("docker", "exec", "--user", "0", project + "-app-1", "rm", "-f", "/tmp/lab-github-source.tar.gz")
            github_archive.unlink()
            if not snapshot["verified"]:
                raise RuntimeError("lab_backup_verification_failed")
            print("LAB_GITHUB_WRAPPER_NORMALIZED_AND_VERIFIED_PASS", flush=True)
        if group == "scoped":
            with timed("setup", "migration_and_archive_checks"):
                # A second authenticated/verified backup has a migration unknown to the
                # target. The live database is returned to normal before any recovery.
                bad = js('const c=m.connection.db.collection("coremigrations");'
                    'await c.insertOne({migrationId:"20990101_999_lab_future",checksum:"f".repeat(64),status:"applied",direction:"up"});'
                    'const api=require("./services/backup");const b=await api.create({pruneAfter:false});' +
                    verify_with_diagnostics + 'await c.deleteOne({migrationId:"20990101_999_lab_future"});'
                    'console.log(JSON.stringify({id:b.id,verified:v.success}))')
                if not bad["verified"]:
                    raise RuntimeError("lab_bad_backup_verification_failed")
                # Repeated immediate verification catches intermittent truncation on the
                # production image's real tar implementation and cleans each extra point.
                for iteration in range(3):
                    check = js('const api=require("./services/backup");const b=await api.create({pruneAfter:false});' +
                        verify_with_diagnostics + 'const removed=await api.remove(b.id);'
                        'console.log(JSON.stringify({verified:v.success,removed}))')
                    if not check.get("verified") or not check.get("removed"):
                        raise RuntimeError("lab_immediate_archive_verification_failed:" + str(iteration))
                print("LAB_REPEATED_IMMEDIATE_ARCHIVE_VERIFICATION_PASS", flush=True)
        volume = json.loads(run("docker", "volume", "inspect", project + "_backups_data"))[0]["Mountpoint"]
        data_ids = {name: json.loads(run("docker", "inspect", project + "-" + name + "-1"))[0]["Id"]
                    for name in release.DATA}
        for sha, image in ((target, image_a), (current, image_b)):
            record = release.STATE / (sha + "-" + uuid.uuid4().hex)
            record.mkdir(mode=0o700)
            host.atomic(record / "state.json", {"state": "active", "sha": sha, "image": image})

        with timed("setup", "switch_release"):
            # Activate a newer, independent synthetic image before pruning A.
            runtime.compose("stop", "vps-manager", "app")
            git("checkout", "--detach", current)
            host.atomic(release.COMPOSE, release.candidate(config, image_b))
            runtime.start("app"); runtime.ready("app", current)
            runtime.start("vps-manager"); runtime.ready("vps-manager", current)
            host.atomic(release.STATE / "state.json", {"state": "active", "sha": current, "image": image_b})
            js('await m.connection.db.collection("labmarkers").updateOne({_id:"marker"},{$set:{value:"B"}});'
               'require("fs").writeFileSync("/app/public/uploads/site/recovery-marker.txt","B");'
               'const d=m.connection.db,id=new m.Types.ObjectId("64a000000000000000000001");'
               'await d.collection("systemtasks").insertOne({_id:id,kind:"backup",title:"Lab task",status:"success",'
               'isTerminal:true,stale:false,lastSourceSeq:1,sourceNamespace:"lab",sourceId:"lab-boundary"});'
               'await d.collection("taskevents").insertOne({taskId:id,seq:1,type:"task.created",'
               'sourceNamespace:"lab",sourceEventId:"lab-boundary-event"});'
               'await d.collection("tasksteps").insertOne({taskId:id,stepKey:"lab",attempt:1,status:"success"});'
               'await d.collection("taskreconcilecheckpoints").insertOne({_id:"lab-boundary",activeCursor:"keep"});'
               'await d.collection("tasknotificationreceipts").insertOne({taskId:id,dedupeKey:"lab-boundary-receipt"});'
               'await d.collection("taskcentersettings").updateOne({_id:"default"},{$set:{labBoundary:"keep"}},{upsert:true});'
               'await d.collection("operationlocks").insertOne({_id:"lab-boundary-lock",kind:"lab",owner:"lab",'
               'expiresAt:new Date(Date.now()+2*60*60*1000)});'
               'console.log("{}")')

        with timed("setup", "installer"):
            # Exercise installer staging against real Git objects and actual Docker
            # state/volume. systemd itself is intentionally not modified by the lab.
            real_run = subprocess.run
            def systemctl(args, *positional, **kwargs):
                if args[0] == "systemctl":
                    active_probe = args[1] == "is-active" and not kwargs.get("check")
                    return subprocess.CompletedProcess(args, 1 if active_probe else 0)
                return real_run(args, *positional, **kwargs)
            with mock.patch.object(host, "module", return_value=release), \
                 mock.patch.object(release, "Production", LabRuntime), \
                 mock.patch.object(host.subprocess, "run", side_effect=systemctl):
                host.install()
            for file in host.CONTROLLER_FILES:
                actual = (host.BASE / "controller" / file).read_bytes()
                expected_bytes = subprocess.check_output(["git", "-C", str(clone), "show", current + ":" + file])
                if actual != expected_bytes:
                    raise RuntimeError("lab_installer_source_mismatch")
            if json.loads((host.BASE / "tools.json").read_text())["services"]["app"]["image"] != image_b:
                raise RuntimeError("lab_installer_tool_mismatch")
            print("LAB_INSTALLER_EXACT_SOURCE_AND_DOCKER_VOLUME_PASS (systemd substituted)", flush=True)

        # Simulate an interrupted older install and a genuinely pruned image.
        tools = json.loads((host.BASE / "tools.json").read_text())
        tools["services"]["app"]["image"] = image_a
        host.atomic(host.BASE / "tools.json", tools)
        config_file = json.loads((host.BASE / "config.json").read_text())
        config_file["toolImage"] = image_a
        host.atomic(host.BASE / "config.json", config_file)
        run("docker", "image", "rm", image_a)

        class LabDriver(host.Driver):
            def __init__(self):
                config = json.loads((host.BASE / "config.json").read_text())
                if config.get("backupRoot") != volume:
                    raise RuntimeError("lab_installer_volume_mismatch")
                super().__init__(release, config)
                self.runtime = LabRuntime(current)

            def tools(self, action, job, rollback="", components=None):
                label = action
                if action == "apply" and components in (["runtime-files"], ["database"]):
                    label += "_" + components[0]
                with timed("tool", label):
                    return super().tools(action, job, rollback, components)

            def prepare(self, job):
                with timed("phase", "preflight"):
                    return super().prepare(job)

            def transition(self, job, journal):
                with timed("phase", "transition"):
                    return super().transition(job, journal)

            def rollback(self, job, journal):
                with timed("phase", "rollback"):
                    return super().rollback(job, journal)

        driver = LabDriver()
        if driver.image_info(image_a) is not None:
            raise RuntimeError("lab_image_not_pruned")
        heartbeat = Path(volume) / ".control/host.json"
        def queue(backup_id, scope, components=None):
            host.atomic(heartbeat, {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, 0o644)
            selection = json.dumps(components)
            return js('const c=require("./services/backupControl");const p=await c.plan("' + backup_id + '","' + scope +
                '",' + selection + ');if(!p.allowed)throw Error(JSON.stringify(p.blockers));'
                'console.log(JSON.stringify(await c.enqueue("' + backup_id + '","' + scope + '",p.confirmation,"lab",'
                '{digest:p.digest,currentSha:p.current.releaseSha,token:p.previewToken},' + selection + ')))')["id"]
        def report(job):
            return json.loads((Path(volume) / ".control/jobs" / (job + ".json")).read_text())
        def marker():
            return js('console.log(JSON.stringify({value:(await m.connection.db.collection("labmarkers").findOne({_id:"marker"})).value,'
                      'file:require("fs").readFileSync("/app/public/uploads/site/recovery-marker.txt","utf8")}))')
        def marker_identity():
            return js('const [c]=await m.connection.db.listCollections({name:"labmarkers"}).toArray();'
                      'console.log(JSON.stringify({uuid:c.info.uuid,'
                      'inode:require("fs").statSync("/app/public/uploads/site/recovery-marker.txt").ino}))')
        def task_boundary():
            return js('const d=m.connection.db,id=new m.Types.ObjectId("64a000000000000000000001");'
                      'const names=["systemtasks","taskevents","tasksteps","taskreconcilecheckpoints",'
                      '"tasknotificationreceipts","taskcentersettings","operationlocks"];const uuids={},indexes={};'
                      'for(const name of names){const [c]=await d.listCollections({name}).toArray();'
                      'uuids[name]=c?.info?.uuid||null;indexes[name]=(await d.collection(name).indexes()).sort((a,b)=>a.name.localeCompare(b.name))};'
                      'const docs=await Promise.all([d.collection(names[0]).findOne({_id:id}),'
                      'd.collection(names[1]).findOne({taskId:id,seq:1}),'
                      'd.collection(names[2]).findOne({taskId:id,stepKey:"lab"}),'
                      'd.collection(names[3]).findOne({_id:"lab-boundary"}),'
                      'd.collection(names[4]).findOne({dedupeKey:"lab-boundary-receipt"}),'
                      'd.collection(names[5]).findOne({_id:"default"}),'
                      'd.collection(names[6]).findOne({_id:"lab-boundary-lock"})]);'
                      'const notice=await d.collection(names[5]).findOne({_id:"database-restore-review"});'
                      'console.log(JSON.stringify({docs,uuids,indexes,notice}))')
        expected_task_boundary = task_boundary()
        if not all(expected_task_boundary["docs"]) or not all(expected_task_boundary["uuids"].values()):
            raise RuntimeError("lab_task_boundary_fixture_missing")
        for name, index in (("systemtasks", "sourceNamespace_1_sourceId_1"),
                            ("taskevents", "taskId_1_seq_1"),
                            ("taskevents", "sourceNamespace_1_sourceEventId_1"),
                            ("tasksteps", "taskId_1_stepKey_1_attempt_1"),
                            ("tasknotificationreceipts", "dedupeKey_1")):
            if not any(item.get("name") == index and item.get("unique") is True
                       for item in expected_task_boundary["indexes"][name]):
                raise RuntimeError("lab_task_boundary_unique_index_missing:" + name + ":" + index)
        if expected_task_boundary.pop("notice") or expected_task_boundary["docs"][0].pop("stale", False):
            raise RuntimeError("lab_task_boundary_fixture_not_fresh")
        def require_task_boundary(stage, database_affected=False):
            actual = task_boundary()
            notice = actual.pop("notice")
            stale = actual["docs"][0].pop("stale", False) if actual["docs"][0] else False
            if (actual != expected_task_boundary or bool(notice) != database_affected or stale != database_affected
                    or (notice and (notice.get("policy") != "preserve-live-task-center-v1"
                                    or notice.get("dispatchPolicy") != "review-before-dispatch-v1"
                                    or notice.get("dispatchState") != "held"
                                    or not re.fullmatch(r"[0-9a-f]{32}", notice.get("dispatchId", ""))))):
                raise RuntimeError("lab_task_boundary_mismatch:" + stage)

        with timed("setup", "protocol"):
            # Probe both real containers: the current image supports the boundary,
            # whereas an otherwise identical synthetic old-protocol layer must be
            # rejected without mounting any live volumes or changing any data.
            protocol_context = directory / "old-protocol"
            protocol_context.mkdir()
            (protocol_context / "Dockerfile").write_text(
                "FROM " + project + ":b\nCOPY old-protocol.js /app/scripts/backup-recovery.js\n")
            (protocol_context / "old-protocol.js").write_text(
                'console.log("BACKUP_RECOVERY_RESULT "+JSON.stringify({protocol:"ismd5-backup-recovery",'
                'version:2,frozenInput:true,frozenCheckpoint:true}));\n')
            old_protocol_tag = project + ":old-protocol"
            tags.append(old_protocol_tag)
            run("docker", "build", "-t", old_protocol_tag, str(protocol_context), timeout=300)
            old_protocol_image = json.loads(run("docker", "image", "inspect", old_protocol_tag))[0]["Id"]
            before_protocol = task_boundary()
            driver.ensure_application_protocol(image_b)
            try:
                driver.ensure_application_protocol(old_protocol_image)
            except RuntimeError as error:
                if str(error) != "recovery_target_protocol_unsupported":
                    raise
            else:
                raise RuntimeError("lab_old_target_protocol_not_blocked")
            if task_boundary() != before_protocol or marker() != {"value": "B", "file": "B"}:
                raise RuntimeError("lab_protocol_probe_mutated_data")
            run("docker", "image", "rm", old_protocol_tag)
            print("LAB_CURRENT_AND_OLD_TARGET_PROTOCOL_GATE_PASS", flush=True)

        def failure_details(job, state):
            try:
                diagnostic = json.loads((host.BASE / "jobs" / job / "diagnostics.json").read_text())
            except (OSError, ValueError):
                diagnostic = None
            return {**lab_job_diagnostic(state, diagnostic), "commands": command_failures[-4:]}
        def require_state_and_marker(job, status, expected, label, injected=None):
            state = report(job)
            if state.get("status") != status:
                raise RuntimeError(label + ":" + json.dumps(failure_details(job, state), sort_keys=True))
            # An unrelated apply error can also end in rolled_back. It must
            # never satisfy a test for a specific later interruption.
            if injected:
                diagnostic = json.loads((host.BASE / "jobs" / job / "diagnostics.json").read_text())
                if diagnostic.get("code") != injected:
                    raise RuntimeError(label + ":injection_not_reached")
            actual = marker()
            if actual != expected:
                details = failure_details(job, state)
                details["databaseMarkerMatches"] = isinstance(actual, dict) and actual.get("value") == expected["value"]
                details["fileMarkerMatches"] = isinstance(actual, dict) and actual.get("file") == expected["file"]
                raise RuntimeError(label + ":" + json.dumps(details, sort_keys=True))
        def remove_lab_backup(backup_id):
            # Only this random disposable volume is touched. Never discard the
            # input needed by later scenarios, and use the application's own
            # protected-backup check rather than bypassing it with root rm.
            if not re.fullmatch(r"[0-9T.Z-]{10,64}", str(backup_id)) or backup_id == snapshot["id"]:
                raise RuntimeError("lab_cleanup_backup_identity_invalid")
            result = js('const ok=await require("./services/backup").remove(' + json.dumps(backup_id) +
                        ');console.log(JSON.stringify({removed:ok}))')
            if not result.get("removed") or (Path(volume) / backup_id).exists():
                raise RuntimeError("lab_cleanup_backup_failed")
        def release_checkpoint(job):
            state = report(job)
            if state.get("status") not in host.TERMINAL or not state.get("rollbackId"):
                raise RuntimeError("lab_checkpoint_not_terminal")
            remove_lab_backup(state["rollbackId"])

        def runtime_only(driver):
            # Files-only recovery must retain B's actual code and database even
            # though the backup was created under A and A's image was pruned.
            files_job = queue(snapshot["id"], "runtime-files")
            host.execute(driver, files_job)
            require_state_and_marker(files_job, "success", {"value": "B", "file": "A"},
                                     "lab_runtime_only_scope_mismatch")
            require_task_boundary("runtime-only")
            if git("rev-parse", "HEAD") != current or json.loads(run("docker", "inspect", project + "-app-1"))[0]["Image"] != image_b:
                raise RuntimeError("lab_runtime_only_changed_code")
            if any((host.BASE / "jobs" / files_job / name).exists() for name in ("snapshot", "checkpoint")):
                raise RuntimeError("lab_terminal_snapshot_cleanup_failed")
            release_checkpoint(files_job)
            js('require("fs").writeFileSync("/app/public/uploads/site/recovery-marker.txt","B");console.log("{}")')
            print("LAB_RUNTIME_ONLY_RETAINS_CODE_AND_DATABASE_PASS", flush=True)

        def files_rollback(driver):
            # A failed files-only recovery rolls back only the selected file volume.
            # The Mongo collection UUID detects a drop/recreate even if its contents
            # are identical, so this also tests against hidden out-of-scope writes.
            before_files_failure = marker_identity()
            files_failed = queue(snapshot["id"], "runtime-files")
            def fail_files_after_apply(sha): raise RuntimeError("lab_injected_files_only_failure")
            driver.runtime.smoke = fail_files_after_apply
            host.execute(driver, files_failed)
            require_state_and_marker(files_failed, "rolled_back", {"value": "B", "file": "B"},
                                     "lab_files_only_rollback_mismatch", injected="lab_injected_files_only_failure")
            if marker_identity()["uuid"] != before_files_failure["uuid"]:
                raise RuntimeError("lab_files_only_rollback_replaced_database")
            require_task_boundary("files-only-rollback")
            release_checkpoint(files_failed)
            print("LAB_FILES_ONLY_ROLLBACK_DOES_NOT_REPLACE_DATABASE_PASS", flush=True)

        def database_rollback(driver):
            # Conversely, a failed database-only recovery must not rewrite the file
            # volume. Compare inode as well as bytes, not merely visible content.
            before_database_failure = marker_identity()
            database_failed = queue(snapshot["id"], "database")
            def fail_database_after_apply(sha): raise RuntimeError("lab_injected_database_only_failure")
            driver.runtime.smoke = fail_database_after_apply
            host.execute(driver, database_failed)
            require_state_and_marker(database_failed, "rolled_back", {"value": "B", "file": "B"},
                                     "lab_database_only_rollback_mismatch", injected="lab_injected_database_only_failure")
            if marker_identity()["inode"] != before_database_failure["inode"]:
                raise RuntimeError("lab_database_only_rollback_replaced_files")
            require_task_boundary("database-only-rollback", database_affected=True)
            release_checkpoint(database_failed)
            print("LAB_DATABASE_ONLY_ROLLBACK_DOES_NOT_REPLACE_FILES_PASS", flush=True)

        def split_rollback(driver):
            # Interrupt a full restore after the real file write and before the
            # database phase starts. Rescue may restore files but must keep the
            # existing Mongo collection UUID.
            before_split_failure = marker_identity()
            split_failed = queue(snapshot["id"], "full")
            original_tools = driver.tools
            def fail_after_files(action, job, rollback="", components=None):
                result = original_tools(action, job, rollback, components)
                if action == "apply" and components == ["runtime-files"]:
                    journal = json.loads((host.BASE / "jobs" / job / "journal.json").read_text())
                    if journal["startedComponents"] != ["runtime-files"]:
                        raise RuntimeError("lab_wrong_restore_phase")
                    raise RuntimeError("lab_injected_failure_between_components")
                return result
            driver.tools = fail_after_files
            host.execute(driver, split_failed)
            require_state_and_marker(split_failed, "rolled_back", {"value": "B", "file": "B"},
                                     "lab_full_files_phase_rollback_mismatch", injected="lab_injected_failure_between_components")
            if marker_identity()["uuid"] != before_split_failure["uuid"]:
                raise RuntimeError("lab_full_files_phase_rollback_replaced_database")
            require_task_boundary("full-files-phase-rollback", database_affected=True)
            release_checkpoint(split_failed)
            print("LAB_FULL_FILES_PHASE_ROLLBACK_DOES_NOT_REPLACE_DATABASE_PASS", flush=True)

        def custom_restore(driver):
            # A custom data/files selection must restore both requested components
            # without changing the current release, even when A's image is pruned.
            custom_job = queue(snapshot["id"], "custom", ["database", "runtime-files"])
            host.execute(driver, custom_job)
            require_state_and_marker(custom_job, "success", {"value": "A", "file": "A"},
                                     "lab_custom_scope_mismatch")
            require_task_boundary("custom-apply", database_affected=True)
            if git("rev-parse", "HEAD") != current or json.loads(run("docker", "inspect", project + "-app-1"))[0]["Image"] != image_b:
                raise RuntimeError("lab_custom_scope_changed_code")
            if any((host.BASE / "jobs" / custom_job / name).exists() for name in ("snapshot", "checkpoint")):
                raise RuntimeError("lab_terminal_snapshot_cleanup_failed")
            release_checkpoint(custom_job)
            js('await m.connection.db.collection("labmarkers").updateOne({_id:"marker"},{$set:{value:"B"}});'
               'require("fs").writeFileSync("/app/public/uploads/site/recovery-marker.txt","B");console.log("{}")')
            print("LAB_CUSTOM_DATA_AND_FILES_RETAIN_CODE_PASS", flush=True)

        def migration_block(driver):
            # Unknown migration in the actual backup must be rejected before any
            # stop/apply or database/file replacement, even if live Mongo is clean.
            before_bad_boundary, before_bad_identity = task_boundary(), marker_identity()
            bad_job = queue(bad["id"], "full")
            host.execute(driver, bad_job)
            bad_report = report(bad_job)
            if bad_report.get("status") != "rejected" or bad_report.get("error") != "migration_schema_newer_than_source":
                raise RuntimeError("lab_incompatible_backup_not_blocked:" + json.dumps(bad_report))
            if (marker() != {"value": "B", "file": "B"} or git("rev-parse", "HEAD") != current
                    or marker_identity() != before_bad_identity or task_boundary() != before_bad_boundary):
                raise RuntimeError("lab_incompatible_backup_mutated_data")
            require_task_boundary("preflight-rejection", database_affected=True)
            remove_lab_backup(bad["id"])
            print("LAB_BACKUP_MIGRATION_BLOCKED_BEFORE_MUTATION_PASS", flush=True)

        # A post-apply failure must roll back using the frozen checkpoint,
        # even if the app-writable copy has been replaced in the meantime.
        def corrupt_public_checkpoint(job):
            checkpoint_id = report(job).get("rollbackId")
            if not checkpoint_id:
                raise RuntimeError("lab_checkpoint_id_missing")
            checkpoint_file = Path(volume) / checkpoint_id / "mongodb/labmarkers.ndjson"
            original_bytes = checkpoint_file.read_bytes()
            corrupted = original_bytes.replace(b'"value":"B"', b'"value":"X"', 1)
            if corrupted == original_bytes:
                raise RuntimeError("lab_checkpoint_marker_not_found")
            checkpoint_file.write_bytes(corrupted)

        def frozen_rollback(driver):
            failed_job = queue(snapshot["id"], "full")
            def fail_after_apply(sha):
                corrupt_public_checkpoint(failed_job)
                raise RuntimeError("lab_injected_post_apply_failure")
            driver.runtime.smoke = fail_after_apply
            host.execute(driver, failed_job)
            require_state_and_marker(failed_job, "rolled_back", {"value": "B", "file": "B"},
                                     "lab_frozen_checkpoint_rollback_mismatch", injected="lab_injected_post_apply_failure")
            require_task_boundary("full-rollback", database_affected=True)
            if git("rev-parse", "HEAD") != current or any(
                    (host.BASE / "jobs" / failed_job / name).exists() for name in ("snapshot", "checkpoint")):
                raise RuntimeError("lab_rollback_identity_or_cleanup_failed")
            release_checkpoint(failed_job)
            print("LAB_POST_APPLY_FAILURE_FROZEN_CHECKPOINT_ROLLBACK_PASS", flush=True)

        def crash_rescue(driver):
            # Interrupt after applying A but before declaring success, as if the
            # coordinator died. A fresh driver must rescue B from its root-private
            # checkpoint even if the app-writable checkpoint has been altered.
            class SimulatedCrash(BaseException):
                pass
            crash_job = queue(snapshot["id"], "full")
            def crash_after_apply(sha):
                raise SimulatedCrash()
            driver.runtime.smoke = crash_after_apply
            try:
                host.execute(driver, crash_job)
            except SimulatedCrash:
                pass
            else:
                # execute() reports ordinary failures through its sanitized job
                # journal instead of raising. Preserve that evidence rather than
                # hiding the reason the crash injection was never reached.
                raise RuntimeError("lab_crash_not_injected:" +
                                   json.dumps(failure_details(crash_job, report(crash_job)), sort_keys=True))
            crashed = report(crash_job)
            checkpoint_id = crashed.get("rollbackId")
            private_job = host.BASE / "jobs" / crash_job
            if (crashed.get("status") != "applying" or not checkpoint_id or
                    not all((private_job / name).is_dir() for name in ("snapshot", "checkpoint"))):
                raise RuntimeError("lab_interrupted_snapshots_not_retained")
            corrupt_public_checkpoint(crash_job)
            driver = LabDriver()
            with timed("phase", "rescue"):
                host.rescue_job(driver, crash_job)
            require_state_and_marker(crash_job, "rolled_back", {"value": "B", "file": "B"},
                                     "lab_frozen_checkpoint_rescue_mismatch")
            require_task_boundary("crash-rescue", database_affected=True)
            if git("rev-parse", "HEAD") != current or any(
                    (private_job / name).exists() for name in ("snapshot", "checkpoint")):
                raise RuntimeError("lab_rescue_identity_or_cleanup_failed")
            release_checkpoint(crash_job)
            print("LAB_CRASH_RESCUE_USES_FROZEN_CHECKPOINT_AND_CLEANS_UP_PASS", flush=True)

        def full_restore(driver):
            job = queue(snapshot["id"], "full")
            journal = driver.prepare(job)
            if not driver.rebuilt_image or journal["target"] != target:
                raise RuntimeError("lab_rebuild_path_not_used")
            if (json.loads((host.BASE / "config.json").read_text())["toolImage"] != image_b or
                    json.loads((host.BASE / "tools.json").read_text())["services"]["app"]["image"] != image_b):
                raise RuntimeError("lab_tool_image_not_repaired")
            print("LAB_PRUNED_IMAGE_REBUILT_AND_TOOL_IMAGE_REPAIRED_PASS", flush=True)
            # Change the app-writable original after preflight. The apply must read
            # the frozen, verified input instead of these altered bytes.
            original_data = Path(volume) / snapshot["id"] / "mongodb/labmarkers.ndjson"
            original = original_data.read_bytes()
            changed = original.replace(b'"value":"A"', b'"value":"X"', 1)
            if original == changed:
                raise RuntimeError("lab_snapshot_marker_not_found")
            original_data.write_bytes(changed)
            driver.transition(job, journal)
            if report(job).get("status") != "success":
                raise RuntimeError("lab_recovery_not_successful")
            host.reconcile_jobs(driver, release)
            if any((host.BASE / "jobs" / job / name).exists() for name in ("snapshot", "checkpoint")):
                raise RuntimeError("lab_terminal_snapshot_cleanup_failed")
            if marker() != {"value": "A", "file": "A"}:
                raise RuntimeError("lab_restored_data_mismatch")
            require_task_boundary("full-apply", database_affected=True)
            print("LAB_TASK_CENTER_BOUNDARY_APPLY_ROLLBACK_AND_CRASH_RESCUE_PASS", flush=True)
            print("LAB_FROZEN_SNAPSHOT_IGNORES_POST_APPROVAL_MUTATION_PASS", flush=True)
            require_identity(journal["image"])
            print("LAB_REAL_BACKUP_REBUILD_RESTORE_AND_DATA_IDENTITY_PASS", flush=True)

        def require_identity(expected_image):
            if run("docker", "exec", project + "-redis-1", "redis-cli", "GET", project + ":marker") != "preserved":
                raise RuntimeError("lab_redis_marker_lost")
            for name, identity in data_ids.items():
                state = json.loads(run("docker", "inspect", project + "-" + name + "-1"))[0]
                if state["Id"] != identity:
                    raise RuntimeError("lab_data_container_recreated")
            for name in release.APPLICATION:
                state = json.loads(run("docker", "inspect", project + "-" + name + "-1"))[0]
                if state["Image"] != expected_image:
                    raise RuntimeError("lab_target_image_not_active")

        # Only scoped creates the incompatible backup. Files-only checks need
        # a fresh Task Center before database writes. Only full ends on A and
        # verifies that rebuilt image inside full_restore.
        scenarios = {
            "scoped": (database_rollback, custom_restore, migration_block),
            "rollback": (files_rollback, split_rollback, frozen_rollback),
            "full": (runtime_only, crash_rescue, full_restore),
        }
        completed = run_scenarios(scenarios[group], LabDriver)
        if group != "full":
            require_identity(image_b)
    finally:
        with timed("phase", "cleanup"):
            if armed:
                subprocess.run(["docker", "compose", "-p", project, "-f", str(release.COMPOSE),
                                "--profile", "cutover", "--profile", "worker", "down", "--volumes", "--remove-orphans"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
            for tag in tags + ["ismd5-recovery:" + expected]:
                subprocess.run(["docker", "image", "rm", tag], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if run("docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=" + project):
                raise RuntimeError("lab_container_cleanup_failed")
            if run("docker", "volume", "ls", "-q", "--filter", "label=com.docker.compose.project=" + project):
                raise RuntimeError("lab_volume_cleanup_failed")
            shutil.rmtree(directory)
            print("LAB_ISOLATED_CLEANUP_PASS", flush=True)
    # A notice remains available via the GitHub checks API even when archived
    # Actions logs cannot be downloaded. Only print it after all checks/cleanup.
    print(f"::notice title=Disposable recovery lab::PASS {group} ({completed}), installer, protocol, "
          "Task Center, data identity and cleanup. CI, Fleet, provider smoke and systemd were substituted.", flush=True)
    print("LAB_COMPLETE " + completed, flush=True)


if __name__ == "__main__":
    main()
