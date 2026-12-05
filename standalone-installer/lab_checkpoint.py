#!/usr/bin/env python3
"""Check an isolated Standalone lab between operator-driven lifecycle steps."""
import argparse
import json
from pathlib import Path
import re
import sys

from deploy_engine import DeployPlanError, PORT_HI, PORT_LO, fqdn
from install_recovery import private_json
from install_session import SessionError
from lab_acceptance import (
    LabError, MONGO_PROBE, PROJECT, REDIS_PROBE, authorize, canonical_repo_digest,
    docker, local_ready, remote_https, safe_tree,
)

ROOT = Path("/srv/quangit-standalone")
MARKER = Path("/etc/quangit/standalone-lab.marker")
DATA = {"mongodb", "redis"}
RUNTIME_VOLUMES = {
    "mongo_data", "mongo_config", "redis_data", "avatars_data", "site_uploads_data",
    "custom_data", "backups_data", "addons_data", "locales_data",
}


def local_docker(*args: str) -> str:
    return docker(ROOT, False, ["--host=unix:///var/run/docker.sock", *args])


def image_ids(refs: dict) -> dict:
    expected = {}
    for service, ref in refs.items():
        image_id, digests = local_docker("image", "inspect", ref, "--format", "{{.Id}} {{json .RepoDigests}}").split(" ", 1)
        if canonical_repo_digest(ref) not in {canonical_repo_digest(value) for value in json.loads(digests)}:
            raise LabError("Local display of the expected image digest could not be verified")
        expected[service] = image_id
    return expected


def capture(args) -> dict:
    domain = fqdn(args.domain)
    if not re.fullmatch(r"[a-f0-9]{40}", args.commit) or not PORT_LO <= args.port <= PORT_HI:
        raise LabError("Expected a full Git SHA and a Standalone loopback port")
    refs = {key: canonical_repo_digest(value) for key, value in (
        ("app", args.app_image), ("mongodb", args.mongo_image), ("redis", args.redis_image)
    )}
    refs["mongo-init"] = refs["mongodb"]
    if args.profile == "full-services":
        refs["vps-manager"] = refs["app"]
    authorize(MARKER, False)
    safe_tree(ROOT, False)
    owner = private_json(ROOT / "owner.json")
    state = private_json(ROOT / "state.json")
    install_id = owner.get("installId", "")
    if (
        owner.get("owner") != "quangit-standalone-installer"
        or owner.get("project") != PROJECT
        or owner.get("commit") != args.commit
        or not re.fullmatch(r"[a-f0-9]{32}", install_id)
        or any(state.get(key) != owner[key] for key in ("installId", "owner", "project", "commit"))
        or state.get("domain") != domain or state.get("appBinding") != f"127.0.0.1:{args.port}"
    ):
        raise LabError("Installation ownership, release or endpoint differs")
    expected_images = image_ids(refs)
    names = local_docker("ps", "-a", "-q", "--filter", "label=com.docker.compose.project=" + PROJECT).splitlines()
    containers = {}
    for container in names:
        raw = local_docker(
            "inspect", "--type=container", "--format",
            '{{index .Config.Labels "com.docker.compose.service"}} {{.Image}} {{json .State}}',
            container,
        )
        service, image_id, state_json = raw.split(" ", 2)
        state = json.loads(state_json)
        if service not in refs or service in containers or image_id != expected_images[service]:
            raise LabError("Unexpected, duplicate or mismatched service image")
        if service == "mongo-init":
            if state["Status"] != "exited" or state["ExitCode"] != 0:
                raise LabError("Mongo init did not complete")
        elif state["Status"] != "running" or state.get("Health", {}).get("Status") != "healthy":
            raise LabError("Required service is not healthy")
        ports = local_docker("port", container).splitlines()
        if ports != ([f"3000/tcp -> 127.0.0.1:{args.port}"] if service == "app" else []):
            raise LabError("Unexpected published endpoint")
        containers[service] = {"id": container, "startedAt": state["StartedAt"], "image": refs[service]}
    if containers.keys() != refs.keys():
        raise LabError("Required Compose service set differs")
    volumes = {}
    for volume in local_docker("volume", "ls", "-q", "--filter", "label=com.docker.compose.project=" + PROJECT).splitlines():
        name, created = local_docker(
            "volume", "inspect", "--format", '{{index .Labels "com.docker.compose.volume"}} {{.CreatedAt}}', volume
        ).split(" ", 1)
        if name in volumes or volume != f"{PROJECT}_{name}" or not created:
            raise LabError("Unexpected or unidentifiable Compose volume")
        volumes[name] = {"name": volume, "createdAt": created}
    if volumes.keys() != RUNTIME_VOLUMES:
        raise LabError("Expected all nine isolated Standalone volumes")
    mongo = local_docker("exec", containers["mongodb"]["id"], "mongosh", "--norc", "--quiet", "--eval", MONGO_PROBE)
    redis = local_docker("exec", containers["redis"]["id"], "sh", "-ec", REDIS_PROBE)
    if mongo != "QIT_MONGO_READY_OK" or redis != "PONG":
        raise LabError("Authenticated MongoDB/Redis health was not confirmed")
    local_ready(args.port, args.commit)
    remote_https(domain, args.commit)
    return {
        "schemaVersion": 1, "kind": "standalone-runtime-checkpoint", "profile": args.profile, "domain": domain,
        "bootId": Path("/proc/sys/kernel/random/boot_id").read_text().strip(), "installId": install_id,
        "commit": args.commit, "containers": containers, "volumes": volumes,
    }


def compare(before: dict, after: dict, operation: str) -> None:
    scope_keys = ("schemaVersion", "kind", "profile", "domain", "installId", "volumes")
    if any(before[key] != after[key] for key in scope_keys) or before["containers"].keys() != after["containers"].keys():
        raise LabError("Host checkpoint scope or persistent volume identities changed")
    if operation == "reboot":
        if before["bootId"] == after["bootId"] or before["commit"] != after["commit"]:
            raise LabError("Reboot did not change boot identity or altered the release")
        for name, item in before["containers"].items():
            observed = after["containers"][name]
            if item["image"] != observed["image"] or (
                name != "mongo-init" and item["startedAt"] == observed["startedAt"]
            ):
                raise LabError("Runtime did not restart with the same image set")
        return
    if before["bootId"] != after["bootId"] or before["commit"] == after["commit"]:
        raise LabError("App upgrade/rollback requires two distinct releases within the same boot")
    for name in DATA:
        if before["containers"][name] != after["containers"][name]:
            raise LabError("App upgrade/rollback recreated or restarted a database service")
    if before["containers"]["app"]["image"] == after["containers"]["app"]["image"]:
        raise LabError("The application image did not change")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--domain", required=True)
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--commit", required=True)
    for name in ("app", "mongo", "redis"):
        parser.add_argument("--" + name + "-image", required=True, help="Expected immutable runtime ref from verified ZIP")
    parser.add_argument("--profile", choices=("standalone", "full-services"), default="standalone")
    parser.add_argument("--operation", choices=("upgrade", "reboot", "rollback"))
    parser.add_argument("--before", type=Path)
    args = parser.parse_args()
    if bool(args.operation) != bool(args.before):
        parser.error("--operation and --before must be supplied together")
    try:
        report = capture(args)
        if args.before:
            compare(json.loads(args.before.read_text()), report, args.operation)
        print(json.dumps(report, sort_keys=True))
        return 0
    except (DeployPlanError, LabError, SessionError, OSError, ValueError, KeyError, TypeError) as exc:
        detail = str(exc) if isinstance(exc, (DeployPlanError, LabError, SessionError)) else "Invalid local checkpoint or runtime response"
        print("BLOCKED: " + detail, file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
