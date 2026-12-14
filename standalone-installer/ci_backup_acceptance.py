#!/usr/bin/env python3
"""Actual synthetic Mongo/Redis backup+restore on a disposable GitHub runner.

Not a VPS executor or a production backup tool. New source AND target projects;
never uses Phase 16 lab storage. No data/credentials/raw command errors logged.
All named data volumes survive cleanup until the hosted runner is destroyed.
"""
from __future__ import annotations

import copy
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

import deploy_engine


class AcceptanceError(Exception):
    pass


def command(args, *, stdin=None, timeout=180):
    try:
        p = subprocess.run(args, input=stdin, capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise AcceptanceError("CI_DR_COMMAND_UNAVAILABLE") from exc
    if p.returncode:
        raise AcceptanceError("CI_DR_COMMAND_FAILED")
    return p.stdout


def docker(*args, **kwargs):
    # Explicit local socket; never honor a remote Docker context/host.
    try:
        return command(["docker", "--host=unix:///var/run/docker.sock", *args], **kwargs)
    except AcceptanceError as exc:
        operation = args[0] if args and args[0] in {"compose", "volume", "network", "container", "inspect", "exec", "run", "wait", "cp"} else "unknown"
        raise AcceptanceError("CI_DR_DOCKER_FAILED_" + operation) from exc


def guarded_config(path: Path, env: dict) -> dict:
    # The repository name is transfer-specific; validate its format and rely on
    # the immutable repository ID for identity.
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}", env.get("GITHUB_REPOSITORY", "")):
        raise AcceptanceError("CI_DR_HOSTED_RUNNER_ONLY")
    required = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",

    }
    if (not re.fullmatch("[1-9][0-9]{0,15}", env.get("GITHUB_REPOSITORY_ID", "")) or any(env.get(key) != value for key, value in required.items())
            or env.get("GITHUB_REF") not in {
                "refs/heads/feat/standalone-installer-core-dryrun",
                "refs/heads/feat/standalone-complete-install",
                "refs/heads/feat/standalone-private-release-permit",
                "refs/heads/feat/standalone-setup-recovery",
                "refs/heads/feat/standalone-private-evidence-transport",
                "refs/heads/feat/standalone-recovery-checkpoint"}):
        raise AcceptanceError("CI_DR_HOSTED_RUNNER_ONLY")
    sha = env.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or env.get("SOURCE_SHA") != sha:
        raise AcceptanceError("CI_DR_SHA_MISMATCH")
    base = Path(env.get("RUNNER_TEMP", "/nonexistent"))
    if not base.is_absolute() or base.resolve() != base or not base.is_dir():
        raise AcceptanceError("CI_DR_PRIVATE_PATH_REQUIRED")
    if path != base / "qit-pr310-ci/stage/compose.json" or path.resolve() != path or path.is_symlink():
        raise AcceptanceError("CI_DR_CONFIG_PATH_REJECTED")
    config = json.loads(path.read_text())
    if (config.get("name") != "qit-pr310-runtime-ci" or
            set(config.get("services", {})) != {"app", "mongodb", "mongo-init", "redis"} or
            config.get("networks", {}).get("backend") != {"internal": True}):
        raise AcceptanceError("CI_DR_UNEXPECTED_COMPOSE")
    if config["services"]["app"]["image"] != "ismd5-pr310-ci:" + sha:
        raise AcceptanceError("CI_DR_WRONG_IMAGE")
    images = {key: config["services"][key]["image"] for key in ("app", "mongodb", "redis")}
    for service, upstream in (("mongodb", "mongo"), ("redis", "redis")):
        if not re.fullmatch(r"docker\.io/library/" + upstream + r"@sha256:[0-9a-f]{64}", images[service]):
            raise AcceptanceError("CI_DR_UNPINNED_DATABASE_IMAGE")
    expected = deploy_engine.build_compose({"release": {"imageDigests": images}, "appBinding": "127.0.0.1:39080"})
    expected["name"] = "qit-pr310-runtime-ci"
    for service in expected["services"].values():
        service["restart"] = "no"
    if config != expected:
        raise AcceptanceError("CI_DR_ALTERED_GENERATED_CONFIG")
    for secret in config["secrets"].values():
        file = path.parent / secret["file"]
        if file.resolve() != file or file.is_symlink() or not file.is_file() or file.stat().st_mode & 0o077:
            raise AcceptanceError("CI_DR_UNSAFE_SECRET_FILE")
    return config


def clone_config(config: dict, project: str, stage: Path, *, target=False) -> dict:
    result = copy.deepcopy(config)
    result["name"] = project
    del result["services"]["app"]
    result["volumes"] = {key: {} for key in ("mongo_data", "mongo_config", "redis_data")}
    result["networks"] = {"backend": {"internal": True}}
    for secret in result["secrets"].values():
        secret["file"] = str(stage / secret["file"])
    result["services"]["mongo-init"]["volumes"] = [str(stage / "mongo-bootstrap.js") + ":/opt/ismd5/mongo-bootstrap.js:ro"]
    if target:
        # A fresh target loads the restored RDB. An empty newly generated AOF
        # would otherwise take precedence over that snapshot.
        service = result["services"]["redis"]
        service["command"] = [service["command"][0].replace("--appendonly yes", "--appendonly no")]
    return result


def require_equal(source, restored, *, gate="logical_data"):
    if source != restored:
        if gate not in {"logical_data", "restored_data", "target_restart_data", "target_volumes", "source_data", "source_identity"}:
            gate = "logical_data"
        detail = {"gate": gate}
        if isinstance(source, dict) and isinstance(restored, dict) and set(source) == {"mongo", "redis"}:
            detail.update(mongoMatched=source["mongo"] == restored.get("mongo"),
                          redisMatched=source["redis"] == restored.get("redis"))
            detail["collections"] = {
                name: {key: source["mongo"].get("collections", {}).get(name, {}).get(key) ==
                            restored.get("mongo", {}).get("collections", {}).get(name, {}).get(key)
                       for key in ("count", "sha256", "indexes")}
                for name in ("qit_dr_sentinel", "records")}
        print("CI_DR_COMPARE_FAILED=" + json.dumps(detail, sort_keys=True), flush=True)
        raise AcceptanceError("CI_DR_MISMATCH_" + gate)


def target_redis_volume(project: str) -> str:
    if not re.fullmatch(r"ismd5-dr-[a-f0-9]{12}", project):
        raise AcceptanceError("CI_DR_TARGET_PROJECT_REJECTED")
    volume = project + "_redis_data"
    # Compose versions can omit unused volumes when only Mongo is selected.
    # This project passed the collision guard before any resources were made.
    if not docker("volume", "ls", "--filter", "name=^" + volume + "$", "-q").strip():
        docker("volume", "create", "--label", "com.docker.compose.project=" + project,
               "--label", "com.docker.compose.volume=redis_data", volume)
    info = json.loads(docker("volume", "inspect", volume))[0]
    labels = info.get("Labels") or {}
    if (info.get("Name") != volume or labels.get("com.docker.compose.project") != project
            or labels.get("com.docker.compose.volume") != "redis_data"):
        raise AcceptanceError("CI_DR_TARGET_REDIS_OWNERSHIP_MISMATCH")
    return volume


def require_clean_stop(state: dict) -> None:
    if (state.get("Status") != "exited" or type(state.get("ExitCode")) is not int
            or state["ExitCode"] != 0 or state.get("OOMKilled") is not False):
        raise AcceptanceError("CI_DR_DATABASE_SHUTDOWN_NOT_CLEAN")


class Project:
    def __init__(self, name, config, folder):
        self.name = name
        self.config = config
        self.path = folder / (name + ".json")
        # Refuse collisions before creating any resource.
        for kind in ("container", "volume", "network"):
            args = [kind, "ls", *(["-a"] if kind == "container" else []),
                    "--filter", "label=com.docker.compose.project=" + name, "-q"]
            if docker(*args).strip():
                raise AcceptanceError("CI_DR_PROJECT_ALREADY_EXISTS")
        self.path.write_text(json.dumps(config))
        self.path.chmod(0o600)

    def compose(self, *args):
        return docker("compose", "-p", self.name, "-f", str(self.path), *args)

    def cid(self, service):
        value = self.compose("ps", "-aq", service).decode().strip()
        if not re.fullmatch(r"[a-f0-9]{64}", value):
            raise AcceptanceError("CI_DR_CONTAINER_MISSING")
        return value

    def healthy(self, service):
        for _ in range(90):
            state = json.loads(docker("inspect", "--format", "{{json .State}}", self.cid(service)))
            if state.get("Health", {}).get("Status") == "healthy":
                return
            if state.get("Status") in ("dead", "exited"):
                break
            time.sleep(2)
        raise AcceptanceError("CI_DR_DB_HEALTH_TIMEOUT")

    def start(self, *, mongo_only=False):
        self.compose("up", "-d", "--no-deps", *(["mongodb"] if mongo_only else ["mongodb", "redis"]))
        self.healthy("mongodb")
        if not mongo_only:
            self.healthy("redis")
        self.compose("up", "-d", "mongo-init")
        if docker("wait", self.cid("mongo-init")).strip() != b"0":
            raise AcceptanceError("CI_DR_REPLICA_INIT_FAILED")

    def snapshot(self, action, stage, image, sha):
        result = docker("run", "--rm", "--network", self.name + "_backend",
                        "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges:true",
                        "--env-file", str(stage / "secrets/app.env"),
                        "-e", "ISMD5_DISPOSABLE_CI=true", "-e", "CI_SOURCE_SHA=" + sha,
                        image, "node", "/app/standalone-installer/ci_dr_fixture.js", action)
        data = json.loads(result)
        if set(data) != {"mongo", "redis"}:
            raise AcceptanceError("CI_DR_INVALID_FINGERPRINT")
        return data

    def identities(self):
        volumes = []
        for key in ("mongo_data", "mongo_config", "redis_data"):
            info = json.loads(docker("volume", "inspect", self.name + "_" + key))[0]
            if info["Labels"]["com.docker.compose.project"] != self.name:
                raise AcceptanceError("CI_DR_VOLUME_OWNERSHIP_MISMATCH")
            volumes.append(hashlib.sha256(json.dumps(info, sort_keys=True).encode()).hexdigest())
        starts = [docker("inspect", "--format", "{{.State.StartedAt}}", self.cid(s)).decode().strip()
                  for s in ("mongodb", "redis")]
        return {"volumes": volumes, "starts": starts}


# Database Tools parse a separate dash-prefixed password as another option.
# Attach the expanded secret as one value for mongodump, mongorestore and mongosh.
MONGO_AUTH = ' --host localhost --username root --password="$(cat /run/secrets/mongo-root-password)" --authenticationDatabase admin'


def run(path: Path):
    config = guarded_config(path, os.environ)
    stage = path.parent
    folder = stage.parent / "dr-acceptance"
    folder.mkdir(mode=0o700)  # no overwrite/reuse
    suffix = os.urandom(6).hex()
    sha = os.environ["SOURCE_SHA"]
    image = "ismd5-pr310-ci:" + sha
    projects = []
    try:
        source = Project("qit-ci-dr-src-" + suffix, clone_config(config, "qit-ci-dr-src-" + suffix, stage), folder)
        projects.append(source)
        target = Project("ismd5-dr-" + suffix, clone_config(config, "ismd5-dr-" + suffix, stage, target=True), folder)
        projects.append(target)
        print("CI_DR_STAGE=source-start", flush=True)
        source.start()
        before = source.snapshot("seed", stage, image, sha)
        identity = source.identities()
        print("CI_DR_STAGE=backup", flush=True)
        mongo = docker("exec", source.cid("mongodb"), "bash", "-ec",
                       "exec mongodump" + MONGO_AUTH + " --db ismd5 --archive --gzip")
        archive = folder / "mongo.archive.gz"
        archive.write_bytes(mongo)
        archive.chmod(0o600)
        if not mongo.startswith(b"\x1f\x8b"):
            raise AcceptanceError("CI_DR_INVALID_MONGO_ARCHIVE")
        docker("exec", source.cid("redis"), "sh", "-ec",
               'REDISCLI_AUTH="$(cat /run/secrets/redis-password)" redis-cli --user ismd5 SAVE')
        rdb = folder / "redis.rdb"
        docker("cp", source.cid("redis") + ":/data/dump.rdb", str(rdb))
        rdb.chmod(0o600)
        if not re.match(rb"REDIS[0-9]{4}", rdb.read_bytes()[:9]):
            raise AcceptanceError("CI_DR_INVALID_REDIS_ARCHIVE")
        print("CI_DR_STAGE=empty-target-start", flush=True)
        target.start(mongo_only=True)
        # Newly created Redis volume, proved empty before writing an RDB.
        volume = target_redis_volume(target.name)
        docker("run", "--rm", "--network=none", "--read-only", "--security-opt=no-new-privileges:true",
               "--mount", "type=volume,src=" + volume + ",dst=/restore",
               "--mount", "type=bind,src=" + str(rdb) + ",dst=/backup.rdb,readonly",
               "--entrypoint", "/bin/sh", config["services"]["redis"]["image"], "-ec",
               'test -z "$(ls -A /restore)"; cp /backup.rdb /restore/dump.rdb; chown redis:redis /restore/dump.rdb; chmod 600 /restore/dump.rdb')
        # Independent Mongo emptiness check before restore, using root auth.
        docker("exec", target.cid("mongodb"), "bash", "-ec",
               'exec mongosh --quiet' + MONGO_AUTH + ' --eval \'if(db.getSiblingDB("ismd5").getCollectionNames().length !== 0) quit(3)\'')
        print("CI_DR_STAGE=restore", flush=True)
        docker("exec", "-i", target.cid("mongodb"), "bash", "-ec",
               "exec mongorestore" + MONGO_AUTH + " --nsInclude='ismd5.*' --archive --gzip", stdin=archive.read_bytes())
        target.compose("up", "-d", "--no-deps", "redis")
        target.healthy("redis")
        require_equal(before, target.snapshot("snapshot", stage, image, sha), gate="restored_data")
        print("CI_DR_STAGE=logical-data-and-indexes-match", flush=True)
        target_identity = target.identities()
        if set(identity["volumes"]) & set(target_identity["volumes"]):
            raise AcceptanceError("CI_DR_VOLUME_OVERLAP")
        # Negative control: corrupt clone data, prove both fingerprints detect it,
        # while original source still matches the quiesced pre-backup snapshot.
        mutated = target.snapshot("mutate", stage, image, sha)
        if mutated["mongo"] == before["mongo"] or mutated["redis"] == before["redis"]:
            raise AcceptanceError("CI_DR_NEGATIVE_CONTROL_FAILED")
        print("CI_DR_MUTATED_CLONE_REJECTED", flush=True)
        target.compose("stop", "mongodb", "redis")
        for service in ("mongodb", "redis"):
            state = json.loads(docker("inspect", "--format", "{{json .State}}", target.cid(service)))
            require_clean_stop(state)
        print("CI_DR_TARGET_DATABASES_CLEAN_SHUTDOWN", flush=True)
        target.compose("start", "mongodb", "redis")
        target.healthy("mongodb")
        target.healthy("redis")
        require_equal(mutated, target.snapshot("snapshot", stage, image, sha), gate="target_restart_data")
        require_equal(target_identity["volumes"], target.identities()["volumes"], gate="target_volumes")
        require_equal(before, source.snapshot("snapshot", stage, image, sha), gate="source_data")
        require_equal(identity, source.identities(), gate="source_identity")
        print("ISMD5_CI_BACKUP_RESTORE_PASS=" + json.dumps({
            "sourceSha": sha, "mongoArchiveSha256": hashlib.sha256(mongo).hexdigest(),
            "redisArchiveSha256": hashlib.sha256(rdb.read_bytes()).hexdigest(),
            "logicalDataMatched": True, "indexesMatched": True,
            "sourceUnchanged": True, "targetRestartPreservedVolumes": True,
            "syntheticHostedRunnerOnly": True, "vpsAcceptance": False,
            "applicationRollbackCertified": False, "productionCertified": False}, sort_keys=True), flush=True)
    finally:
        for project in reversed(projects):
            # No -v/prune. Named volumes deliberately survive for runner teardown.
            project.compose("down", "--timeout", "20", "--remove-orphans")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        run(Path(sys.argv[1]))
    except Exception as exc:
        # AcceptanceError messages are fixed codes from this module, never
        # subprocess output. Unknown exceptions expose only a class name.
        code = str(exc) if isinstance(exc, AcceptanceError) else type(exc).__name__
        print("CI_DR_ACCEPTANCE_FAILED=" + code + " (raw errors suppressed)", file=sys.stderr)
        raise SystemExit(3)
