#!/usr/bin/env python3
"""CI-gated AWS source releases using the audited, active Compose contract.

Only application images and explicitly reviewed app overlays may change. MongoDB/Redis are inspected, never started,
recreated or restarted. Secrets stay in root-private host files. The same
transaction is exercised by the isolated Ubuntu rollout/rollback lab.
"""
from __future__ import annotations

import argparse
import datetime
import ast
import copy
from contextlib import ExitStack, contextmanager
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import socket
import stat
import subprocess
import threading
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
APP = Path("/www/wwwroot/quangit.pro")
COMPOSE = Path("/srv/quangit-production-candidate/compose.json")
STATE = Path("/var/lib/quangit-release/aws-source")
EDITOR_STATE = Path("/www/backup/app-updates/code-editor")
HOST = "ip-172-31-31-107"
PROJECT = "quangitpro"
HOST_UPDATE = Path("/www/server/app-update")
SYSTEMD_DIR = Path("/etc/systemd/system")
FLEET = HOST_UPDATE / "vps-primary-agent.php"
# Fleet includes gate, probes, routing and drain. Leave five minutes of
# the 60-minute command budget for non-drain work; never relax readiness.
FLEET_RELEASE_TIMEOUT = 60 * 60
FLEET_DRAIN_TIMEOUT = 55 * 60
DEPLOY_CAPACITY_TTL = 4 * 60 * 60
DRAIN_COUNT_KEYS = ("http", "jobs", "cron", "addons", "background", "outbox")
ADMIN_OPERATIONS = HOST_UPDATE / "admin-operations-agent.php"
MODE = Path("/www/server/app-update/ghcr-production-mode.json")
CONTRACT_HASH = "b5798bc106dad22a234053b8066d0627d27be710ca420d80272c0ba007f7fb6e"
SHA = re.compile(r"^[a-f0-9]{40}$")
IMAGE = re.compile(r"^sha256:[a-f0-9]{64}$")
APPLICATION = ("app", "vps-manager")
DATA = ("mongodb", "redis")
DATA_IMAGES = {
    "mongodb": "sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4",
    "redis": "sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537",
}
MONGO_INIT = "/root/quangit-migration-20261108/staging/source-config/www/wwwroot/quangit.pro/deploy/mongo-init.js"
MONGO_INIT_HASH = "ed0d7e128b874bfd84fb92b9cb593f93a77f353c46dc6bc8d17060ab4c780abb"
BIND_SOURCES = {
    "/app/nginx-error-pages": "/www/wwwroot/quangit.pro/error-pages",
    "/app/locales/runtime": "/www/wwwroot/quangit.pro/locales/runtime",
    "/run/secrets/system_update_key": "/www/server/app-update/id_ed25519",
    "/opt/app/mongo-init.js": MONGO_INIT,
}
DOCKER_HELPERS = ("docker-inventory.php", "docker-operation.php", "docker-monitor.py")
HELPERS = ("verify-release-ci.php", "system-ci.php", "production-updates.php", "production-provision.php", "production-app.php", "production-profiles.php", "ismd5-profile-cleanup.service", "ismd5-profile-cleanup.timer", "load-balancer-agent.php", "lb-a.php",
           "production-ci-observer.php", "setup-ci-observer-ssh.py",
           "verify-release-evidence.php", "admin-staging-runtime.cjs", "admin-operations-agent.php",
           "admin-operations-source.php", "code-editor-tools.php", "code-editor-publish.php",
           "code-editor-preview.php", "code-editor-preview-setup.php", "code-editor-preview-gateway.cjs",
           "admin-assistant-patch.php", "admin-assistant-actions.php", "admin-assistant-status.php",
           "release-scope.php", "update-notes.php", *DOCKER_HELPERS, "update-agent.php",
           "vps-host-common.php", "vps-primary-state.php", "vps-primary-agent.php",
           "vps-node-agent.php", "nginx-manager-host.py", "admin-disk-usage.py")
PROGRESS = Path("/www/backup/app-updates/production/runs")
HELPER_STATE = ("deploy.sh", "fleet-storage.Dockerfile", "nginx-manager-release", "nginx-manager.json")
BACKUP_RECEIPT_PREFIX = "ISMD5_VERIFIED_BACKUP "


class Blocked(Exception):
    pass


def command_error(args, error):
    """Only emit fixed codes. Arguments and captured output may contain credentials."""
    if args[:2] == ("docker", "build"):
        return "docker_build_failed"
    if args[:2] == ("docker", "run"):
        if args[-3:] == ("npm", "run", "check:deploy"):
            return "docker_deploy_check_failed"
        if args[-3:-1] == ("node", "scripts/ci/assistant-image-smoke.cjs"):
            return "docker_runbook_check_failed"
    if args[:3] == ("docker", "image", "inspect"):
        return "docker_image_inspect_failed"
    if args[:2] == ("docker", "compose"):
        if "scripts/release-smoke.js" in args:
            return "docker_provider_check_failed"
        return "docker_compose_failed"
    contexts = {
        ("php", str(FLEET), "--gate"): ("fleet_gate", "error", frozenset((
            "fleet_auto_update_paused", "fleet_rollout_incomplete", "fleet_operation_in_progress",
            "fleet_policy_unavailable", "host_operation_busy", "php_curl_required", "healthy_peer_required",
        ))),
    }
    context = contexts.get(tuple(args))
    if tuple(args) == ("php", str(FLEET), "--gate", "editor-local"):
        name, field, allowed = contexts[("php", str(FLEET), "--gate")]
        context = (name, field, allowed | {"editor_local_requires_single_primary"})
    if len(args) in (4, 5) and tuple(args[:3]) == ("php", str(FLEET), "--release") and args[3] in ("begin", "end"):
        context = ("fleet_release_" + args[3], "error", frozenset((
            "main_sha_changed", "github_ci_unavailable", "ci_not_passed", "github_app_permissions_missing",
            "public_recovery_source_ci_unverified", "public_recovery_deploy_unverified",
            "public_source_run_unverified", "public_source_context_rejected", "source_approval_required",
            "exact_release_ci_required", "editor_local_requires_single_primary", "editor_local_release_invalid",
            "fleet_operation_in_progress", "fleet_auto_update_paused", "fleet_rollout_incomplete",
            "fleet_policy_unavailable", "healthy_peer_required", "host_operation_busy", "routing_reload_not_verified",
            "editor_local_primary_not_routed", "node_not_ready", "php_curl_required",
            "drain_timeout", "invalid_drain_timeout", "canary_sample_required", "canary_regression",
            "fallback_unverified", "release_metrics_limit", "release_metrics_missing",
        )))
    if len(args) in (3, 4) and args[0] == "php" and args[1] in (
        str(HOST_UPDATE / "verify-release-ci.php"), str(ROOT / "scripts/verify-release-ci.php"),
    ):
        context = ("release_ci", "reason", frozenset((
            "github_app_permissions_missing", "source_approval_required",
            "invalid_target", "github_ci_token_missing", "invalid_repository",
            "github_ci_unavailable", "ci_not_passed", "main_sha_changed",
            "public_source_context_rejected", "public_source_repository_rejected", "public_source_run_unverified",
            "public_recovery_context_rejected", "public_recovery_deploy_unverified",
            "public_recovery_source_ci_unverified",
        )))
        if args[3:] == ("--backup-recovery",):
            name, field, allowed = context
            context = (name, field, allowed | {
                "backup_recovery_context_rejected", "rollback_ci_missing", "rollback_ci_pending",
                "rollback_deploy_evidence_missing", "current_source_mismatch", "repository_id_mismatch",
                "repository_name_mismatch", "repository_not_approved", "repository_default_branch_mismatch",
                "source_approval_required", "github_app_installation_mismatch", "github_app_permissions_missing",
            })
    if (len(args) == 4 and args[0] == "php" and Path(args[1]).name == ADMIN_OPERATIONS.name
            and args[2] == "admin-operations"
            and args[3] in ("capacity-reserve", "capacity-release")):
        context = (args[3].replace("-", "_"), "error", frozenset((
            "command_not_allowed", "invalid_input", "invalid_token", "invalid_budget",
            "lease_budget", "lease_owner", "insufficient_capacity", "state_unavailable",
            "state_write_failed", "state_busy", "collector_unavailable",
        )))
    if context is None:
        return "command_failed:" + Path(args[0]).name
    name, field, allowed = context
    if name.startswith("fleet_release_"):
        # Emit only bounded numeric counters, not captured PHP/Docker output.
        drain_diagnostics(getattr(error, "stderr", None))
        if isinstance(error, subprocess.TimeoutExpired):
            return name + "_timeout"
    output = getattr(error, "stdout", None)
    if isinstance(output, (bytes, str)) and len(output) <= 16384:
        try:
            payload = json.loads(output)
            value = payload.get(field) if isinstance(payload, dict) else None
            if field == "error" and isinstance(value, dict):
                value = value.get("code")
            if isinstance(value, str) and value in allowed:
                return name + "_blocked:" + value
        except (ValueError, UnicodeError):
            pass
    return name + "_command_failed"


def drain_diagnostics(raw):
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", errors="replace")
    if not isinstance(raw, str) or len(raw) > 65536:
        return
    for line in raw.splitlines()[-140:]:
        if not line.startswith("FLEET_DRAIN_COUNTS "):
            continue
        try:
            data = json.loads(line.removeprefix("FLEET_DRAIN_COUNTS "))
            if (isinstance(data, dict) and set(data) == set(DRAIN_COUNT_KEYS)
                    and all(type(value) is int and 0 <= value <= 10**7 for value in data.values())):
                print("FLEET_DRAIN_COUNTS " + json.dumps(data, sort_keys=True), flush=True)
        except (ValueError, TypeError):
            pass


def require(condition, code):
    if not condition:
        raise Blocked(code)


def module(name):
    path = Path(__file__).with_name(name + ".py")
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), path)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode()


def atomic(path, content, mode=0o600):
    path = Path(path)
    require(not path.is_symlink(), "symlink_destination")
    fd, temporary = tempfile.mkstemp(prefix=".release-", dir=path.parent)
    try:
        os.fchmod(fd, mode)
        with os.fdopen(fd, "wb") as out:
            out.write(content)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temporary, path)
        parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(parent)
        finally:
            os.close(parent)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


PAGE_TARGET = "/app/nginx-error-pages"
PAGE_BIND = BIND_SOURCES[PAGE_TARGET] + ":" + PAGE_TARGET


def configure_error_pages(app, mode):
    """Only migrate the one known app bind, never an operator-supplied path."""
    env, mounts = app["environment"], app["volumes"]
    require(mode in ("ro", "rw") and env.get("ERROR_PAGES_STATIC_DIR", PAGE_TARGET) == PAGE_TARGET,
            "error_pages_directory_invalid")
    env["ERROR_PAGES_STATIC_DIR"] = PAGE_TARGET
    entries = [i for i, value in enumerate(mounts) if isinstance(value, str) and
               value.split(":")[1:2] == [PAGE_TARGET]]
    require(len(entries) <= 1, "duplicate_error_pages_bind")
    bind = PAGE_BIND + (":ro" if mode == "ro" else "")
    if entries:
        require(mounts[entries[0]] in (PAGE_BIND, PAGE_BIND + ":ro"), "unapproved_error_pages_bind")
        mounts[entries[0]] = bind
    else:
        anchor = BIND_SOURCES["/app/locales/runtime"] + ":/app/locales/runtime"
        require(mounts.count(anchor) == 1, "error_pages_bind_anchor_missing")
        mounts.insert(mounts.index(anchor), bind)


def prepare_error_pages():
    """The host grants only the dedicated directory to the unprivileged app group."""
    folder = APP / "error-pages"
    require(str(folder) == BIND_SOURCES[PAGE_TARGET] and APP.resolve(strict=True) == APP,
            "error_pages_parent_invalid")
    folder.mkdir(mode=0o755, exist_ok=True)
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        require(info.st_uid == 0 and info.st_gid in (0, 1000) and not info.st_mode & 0o002,
                "error_pages_ownership_invalid")
        for name in (".error-pages-shared", "502.html", "503.html", "504.html"):
            try:
                entry = os.stat(name, dir_fd=fd, follow_symlinks=False)
            except FileNotFoundError:
                continue
            require(stat.S_ISREG(entry.st_mode), "error_pages_file_invalid")
        if info.st_gid != 1000:
            os.fchown(fd, -1, 1000)
        if stat.S_IMODE(info.st_mode) != 0o775:
            os.fchmod(fd, 0o775)
    finally:
        os.close(fd)


def candidate(base, image, retire_observation=False, page_mode=None):
    require(bool(IMAGE.fullmatch(image)), "candidate_image_id_invalid")
    result = copy.deepcopy(base)
    for name in APPLICATION:
        result["services"][name]["image"] = image
    if page_mode:
        configure_error_pages(result["services"]["app"], page_mode)
    if retire_observation:
        template = module("production-compose-template")
        # Validate the complete approved overlay before removing exactly its
        # app-only variables and read-only mount. Do not normalize other overlays.
        normalized = template.canonical_overlays(base["services"])["app"]
        if template.without_ci_observation(normalized) != normalized:
            app = result["services"]["app"]
            for key in template.OBSERVATION_ENV:
                del app["environment"][key]
            approved = (template.OBSERVATION_MOUNT, template.OBSERVATION_MOUNT.replace("ismd5", "quangit"))
            app["volumes"] = [mount for mount in app["volumes"] if mount not in approved]
    return result


def scope(base, proposed, image, retire_observation=False, page_mode=None):
    # Compare the entire document, including every unrelated bind and permission.
    require(proposed == candidate(base, image, retire_observation, page_mode), "non_application_image_change")


def contract(raw, blueprint):
    require(hashlib.sha256(canonical(blueprint)).hexdigest() == CONTRACT_HASH,
            "unreviewed_compose_blueprint")
    template = module("production-compose-template")
    # Admit the previous read-only layout or an absent binding without
    # modifying live state. The runtime guard still checks the original document.
    normalized = copy.deepcopy(raw)
    configure_error_pages(normalized["services"]["app"], "rw")
    require(template.transform(normalized) == blueprint, "active_compose_contract_drift")
    for name, service in template.canonical_overlays(raw["services"]).items():
        for mount in service.get("volumes", []):
            if name == "app" and mount in (template.OBSERVATION_MOUNT, template.CRAWLER_CONTROL_MOUNT,
                                            template.ZALO_SCAN_MOUNT):
                continue
            if name == "app" and mount in template.REALTIME_MOUNTS:
                continue
            if name in template.TASK_JOURNAL_SERVICES and mount in template.TASK_JOURNAL_MOUNTS:
                continue
            parts = mount.split(":")
            if parts[0].startswith("/"):
                require(BIND_SOURCES.get(parts[1]) == parts[0], "unapproved_host_bind_source")


def runtime_semantics(resolved, states):
    template = module("production-compose-template")
    for name, state in states.items():
        expected = resolved["services"][name]
        config = state["Config"]
        host = state["HostConfig"]
        env = dict(value.split("=", 1) for value in config.get("Env", []))
        scanner = env.get(template.ZALO_SCAN_KEY)
        require(scanner == expected.get("environment", {}).get(template.ZALO_SCAN_KEY)
                and (scanner is None or (name == "app" and scanner == template.ZALO_SCAN_SOCKET)),
                "zalo_scanner_environment_drift:" + name)
        require(all(env.get(key) == str(value) for key, value in expected.get("environment", {}).items()),
                "actual_environment_drift:" + name)
        require(config.get("Cmd") == expected.get("command"), "actual_command_drift:" + name)
        ports = {}
        for port in expected.get("ports", []):
            key = str(port["target"]) + "/" + port.get("protocol", "tcp")
            ports.setdefault(key, []).append({"HostIp": port.get("host_ip", ""), "HostPort": str(port["published"])})
        require((host.get("PortBindings") or {}) == ports, "actual_published_ports_drift:" + name)
        networks = {resolved["networks"][key]["name"] for key in expected.get("networks", {})}
        require(set(state["NetworkSettings"]["Networks"]) == networks, "actual_network_drift:" + name)
        realtime = {k: v for k, v in env.items() if k.startswith("REALTIME_APPS_")}
        expected_rt = {k: v for k, v in expected.get("environment", {}).items() if k.startswith("REALTIME_APPS_")}
        require(realtime == expected_rt and (not realtime or (
            name == "app" and realtime == module("production-compose-template").REALTIME_ENV
        )), "realtime_environment_drift:" + name)
        mika = {k: v for k, v in env.items() if k.startswith("MIKA_")}
        configured = {k: str(v) for k, v in expected.get("environment", {}).items() if k.startswith("MIKA_")}
        require(mika == configured and (not mika or name == "app"), "mika_environment_drift:" + name)
        if mika:
            gateway = module("production-compose-template").mika_gateway(mika)
            attached = state["NetworkSettings"]["Networks"]
            require(len(attached) == 1 and next(iter(attached.values())).get("Gateway") == gateway,
                    "mika_gateway_mismatch")
        require(not host.get("Privileged") and not host.get("CapAdd"), "privileged_service:" + name)


def progress_receipt():
    run = os.environ.get("ISMD5_PRODUCTION_RUN_ID", "")
    attempt = os.environ.get("ISMD5_PRODUCTION_RUN_ATTEMPT", "")
    sha = os.environ.get("ISMD5_CI_VERIFIED_SHA", "")
    if not (re.fullmatch(r"[1-9][0-9]{0,15}", run)
            and re.fullmatch(r"[1-9][0-9]{0,3}", attempt) and SHA.fullmatch(sha)):
        return None
    if (PROGRESS.is_symlink() or not PROGRESS.is_dir() or PROGRESS.stat().st_uid != 0
            or PROGRESS.stat().st_mode & 0o077):
        return None
    return PROGRESS / (run + "-" + attempt + ".json"), sha, run, attempt


def append_progress(receipt, sha, entry):
    journal = receipt.with_suffix(".journal.json")
    entries = []
    if journal.is_file():
        previous = json.loads(journal.read_text())
        if previous.get("sha") == sha:
            entries = previous.get("entries", [])
    elif receipt.is_file():
        previous = json.loads(receipt.read_text())
        if previous.get("sha") == sha and previous.get("phase") == "checking_host":
            started = datetime.datetime.fromtimestamp(receipt.stat().st_mtime, datetime.timezone.utc)
            entries.append({"phase": "checking_host", "at": started.isoformat()})
    entry["at"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    atomic(journal, json.dumps({"sha": sha, "entries": (entries + [entry])[-100:]}).encode())


def metrics(values):
    # Auxiliary telemetry can never authorize or block an activation.
    try:
        context = progress_receipt()
        data = {k: v for k, v in values.items() if type(v) is int and 0 <= v < 2**53}
        if context and data:
            append_progress(context[0], context[1], {"metrics": data})
    except (ValueError, OSError):
        pass


def capacity_preview(runtime):
    """Read-only upper bound. Shared layers cannot be counted as reclaimed bytes."""
    try:
        protected = {item["Image"] for item in runtime.states.values()}
        for path in STATE.glob("*/state.json"):
            journal = json.loads(path.read_text())
            protected.update(journal["old_images"].values())
            protected.add(journal["image"])
        used = set(runtime.command("docker", "ps", "-aq", "--no-trunc").split())
        if used:
            protected.update(runtime.command("docker", "inspect", "--format", "{{.Image}}", *used).split())
        candidates = set(runtime.command("docker", "image", "ls", "--filter", "dangling=true",
                                         "--no-trunc", "-q").split()) - protected
        size = 0
        if candidates and len(candidates) <= 500:
            size = sum(map(int, runtime.command("docker", "image", "inspect", "--format",
                                                "{{.Size}}", *candidates).split()))
        metrics({"protectedImages": len(protected), "unusedImages": len(candidates),
                 "previewBytes": size if len(candidates) <= 500 else None,
                 "freeBytes": shutil.disk_usage(STATE).free, "reservedBytes": 2147483648})
    except (Blocked, KeyError, ValueError, OSError, TypeError):
        pass


def host_sample():
    ticks = list(map(int, Path("/proc/stat").read_text().splitlines()[0].split()[1:9]))
    memory = {row.split(":")[0]: int(row.split()[1]) for row in Path("/proc/meminfo").read_text().splitlines()}
    io = 0
    for row in Path("/proc/diskstats").read_text().splitlines():
        fields = row.split()
        if (Path("/sys/block") / fields[2] / "device").exists():
            io += (int(fields[5]) + int(fields[9])) * 512
    return sum(ticks), ticks[3] + ticks[4], round(100 * (1 - memory["MemAvailable"] / memory["MemTotal"])), io


class Observation:
    # One private loopback request through the public TLS virtual host per sample.
    # Never store headers, response bytes, request paths, addresses or credentials.
    def __init__(self):
        self.stop = threading.Event()
        self.summary = {}

    def sample(self):
        previous = None
        last = time.monotonic()
        while not self.stop.is_set():
            try:
                current = host_sample()
                self.summary["peakRam"] = max(current[2], self.summary.get("peakRam", 0))
                if previous and current[0] > previous[0]:
                    cpu = round(100 * (1 - (current[1] - previous[1]) / (current[0] - previous[0])))
                    self.summary["peakCpu"] = max(cpu, self.summary.get("peakCpu", 0))
                    self.summary["ioBytes"] = self.summary.get("ioBytes", 0) + max(0, current[3]-previous[3])
                previous = current
            except (IndexError, KeyError, ValueError, OSError, ZeroDivisionError):
                pass
            try:
                response = subprocess.run(["curl", "--disable", "-s", "--noproxy", "*", "--max-time", "2",
                                           "--resolve", "quangit.pro:443:127.0.0.1", "-o", "/dev/null",
                                           "-w", "%{http_code}", "https://quangit.pro/api/system/health"],
                                          timeout=3, capture_output=True)
                now = time.monotonic()
                if response.stdout == b"200" or "probes" in self.summary:
                    self.summary["probes"] = self.summary.get("probes", 0) + 1
                    self.summary["downtimeMs"] = self.summary.get("downtimeMs", 0) + (
                        0 if response.stdout == b"200" else round((now-last) * 1000))
                last = now
            except (OSError, subprocess.SubprocessError):
                pass
            self.stop.wait(2)

    def __enter__(self):
        self.worker = threading.Thread(target=self.sample, daemon=True)
        self.worker.start()
        return self

    def __exit__(self, *_):
        self.stop.set()
        self.worker.join(4)
        metrics(self.summary.copy())


def repository_id():
    prefix = "UPDATE_" if "UPDATE_GITHUB_REPOSITORY" in os.environ or "UPDATE_GITHUB_REPOSITORY_ID" in os.environ else ""
    value = os.environ.get(prefix + "GITHUB_REPOSITORY_ID", "")
    require(re.fullmatch(r"[1-9][0-9]{0,15}", value), "production_repository_invalid")
    return int(value)


def update_progress(phase, reason=None, result=None):
    try:
        location = progress_receipt()
        if location is None:
            return
        receipt, sha, run, attempt = location
        event = {"sha": sha, "phase": phase}
        if result is not None:
            event.update(result, version=1, repositoryId=repository_id(), runId=int(run),
                         attempt=int(attempt), environment="production")
        event["observedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        if reason and re.fullmatch(r"[A-Za-z0-9_.:-]{1,120}", reason):
            event["reason"] = reason
        try:
            append_progress(receipt, sha, {key: event[key] for key in ("phase", "reason") if key in event})
        except (OSError, ValueError):
            pass
        atomic(receipt, json.dumps(event).encode())
    except OSError:
        # Production success is decided by the runtime gates, even if progress storage is unavailable.
        pass


def visible_build(args, env, timeout):
    """Stream the normal workflow output and keep safe BuildKit milestones for the Admin journal."""
    try:
        location = progress_receipt()
    except OSError:
        location = None
    if not location:
        subprocess.run(args, timeout=timeout, check=True, env=env)
        return
    receipt, sha, _, _ = location
    with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env) as child:
        def forward():
            for line in iter(lambda: child.stdout.readline(16384), b""):
                sys.stdout.buffer.write(line)
                sys.stdout.buffer.flush()
                match = re.fullmatch(rb"#([0-9]{1,3}) (?:DONE(?: [0-9.]+s)?|CACHED|ERROR(?::[^\r\n]*)?)\s*",
                                     line)
                if not match:
                    continue
                status = line.split(maxsplit=2)[1].split(b":")[0].decode()
                try:
                    append_progress(receipt, sha, {"buildStep": int(match[1]), "status": status.lower()})
                except (OSError, ValueError):
                    pass

        output = threading.Thread(target=forward, daemon=True)
        output.start()
        try:
            code = child.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
            raise
        finally:
            output.join()
        if code:
            raise subprocess.CalledProcessError(code, args)


@contextmanager
def production_update():
    """Publish only while the exclusive production lock is held, across image replacement and restore."""
    directory = APP / "locales/runtime"  # existing bind shared by old, new and Fleet web processes
    require(directory.is_dir() and not directory.is_symlink(), "update_directory_missing")
    marker = directory / ".managed-production-update"
    stopped = threading.Event()
    with tempfile.NamedTemporaryFile(dir=directory, prefix=".managed-updating-", delete=False) as lease:
        def renew():
            while not stopped.wait(20):
                try:
                    os.utime(lease.fileno())
                except OSError as error:
                    # No synthetic heartbeat. Readers expire the last successful
                    # write while this controller retries on its original inode.
                    print(f"Maintenance heartbeat failed (errno={error.errno})", file=sys.stderr, flush=True)

        worker = threading.Thread(target=renew, daemon=True)
        try:
            os.fchmod(lease.fileno(), 0o644)
            os.replace(lease.name, marker)
            worker.start()
            print("Production maintenance started", flush=True)
            yield
        finally:
            stopped.set()
            if worker.is_alive():
                worker.join()
            # Never remove a replacement lease. The web tier also expires a lost heartbeat.
            try:
                if os.path.samestat(marker.lstat(), os.fstat(lease.fileno())):
                    marker.unlink()
            except FileNotFoundError:
                pass
            Path(lease.name).unlink(missing_ok=True)


def failure_code(error):
    if isinstance(error, Blocked) and re.fullmatch(r"[a-z0-9_.:-]{1,100}", str(error)):
        return str(error)
    return "release_operation_failed"


def rollout(runtime, image, sha):
    """Shared production/lab transaction. No alternative database-start path."""
    require(bool(SHA.fullmatch(sha)), "target_sha_invalid")
    require(bool(IMAGE.fullmatch(image)), "candidate_image_id_invalid")
    runtime.recheck()
    update_progress("verified_backup_and_journal")
    print("AWS_SOURCE_PHASE verified_backup_and_journal", flush=True)
    journal = runtime.prepare_journal(image, sha)
    if getattr(runtime, "rollback_from", None):
        runtime.verify_rollback_migrations()
        journal["rollback"] = True
        journal["rollbackSource"] = json.loads(runtime.rollback_source)
    step = "fleet_begin"
    began = False
    try:
        # The durable recovery fence precedes the first Fleet/container mutation.
        began = True
        runtime.mark(journal, "transitioning")
        runtime.fleet("begin")
        step = "stop_manager"
        runtime.stop_worker()
        step = "editor_baseline"
        runtime.editor_baseline()
        step = "checkout_and_compose"
        update_progress("checkout_and_compose")
        print("AWS_SOURCE_PHASE checkout_and_compose", flush=True)
        if not getattr(runtime, "editor", None):
            runtime.checkout(sha)
        runtime.activate_compose(image)
        step = "start_app"
        update_progress("start_app")
        print("AWS_SOURCE_PHASE start_app", flush=True)
        runtime.start("app")
        runtime.ready("app", sha)
        step = "start_manager"
        update_progress("start_manager")
        print("AWS_SOURCE_PHASE start_manager", flush=True)
        runtime.start("vps-manager")
        step = "verify"
        runtime.verify(image, sha)
        step = "provider_smoke"
        update_progress("provider_smoke_and_commit")
        print("AWS_SOURCE_PHASE provider_smoke_and_commit", flush=True)
        runtime.smoke(sha)
        if getattr(runtime, "rollback_from", None):
            step = "fleet_end"
            runtime.fleet("end")
            runtime.install_helpers()
        else:
            if not getattr(runtime, "editor", None):
                step = "helpers"
                runtime.install_helpers()
            step = "fleet_end"
            runtime.fleet("end")
        step = "commit"
        runtime.mark(journal, "active")
        return journal
    except Exception as issue:
        if began:
            failed_at = time.monotonic()
            journal["failure"] = {"step": step, "reason": failure_code(issue)}
            runtime.mark(journal, "recovery_required")
            try:
                runtime.restore(journal)
            except Exception as recovery:
                journal["recoveryFailure"] = failure_code(recovery)
                runtime.mark(journal, "recovery_required")
                raise
            finally:
                metrics({"recoveryMs": round((time.monotonic()-failed_at)*1000)})
        raise


class Production:
    def __init__(self, sha):
        self.sha = sha
        # Prefer the explicit update repository, then the Actions repository
        # context. Never hardcode a transfer-specific owner.
        prefix = "UPDATE_" if "UPDATE_GITHUB_REPOSITORY" in os.environ or "UPDATE_GITHUB_REPOSITORY_ID" in os.environ else ""
        repository = os.environ.get(prefix + "GITHUB_REPOSITORY")
        require(repository, "production_repository_missing")
        require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}", repository),
                "production_repository_invalid")
        self.repository = repository
        self.base = None
        self.old = None
        self.states = None
        self.journal = None
        self.backup_id = None
        self.editor = None
        self.previous_editor = None
        self.running_sha = None
        self.public_recovery_source = None
        self.recovery = None
        self.lock_fd = None
        self.baseline_verifier = None
        self.page_mode = None
        self.rollback_from = None
        self.rollback_source = None

    def command(self, *args, data=None, timeout=60, visible=False, raw=False, extra_env=None):
        # Never include stderr/arguments in an error: Compose/env/backup may be private.
        # The editor launches this coordinator from a forced SSH command. Its
        # local helpers must parse their own arguments, not the SSH request.
        env = os.environ.copy()
        env.pop("SSH_ORIGINAL_COMMAND", None)
        if extra_env:
            env.update(extra_env)
        try:
            if visible and args[:2] == ("docker", "build") and not self.editor:
                visible_build(args, env, timeout)
                return ""
            result = subprocess.run(args, input=data, stdout=None if visible else subprocess.PIPE,
                                    stderr=None if visible else subprocess.PIPE, timeout=timeout,
                                    check=True, env=env, pass_fds=(() if self.lock_fd is None else (self.lock_fd,)))
            if len(args) >= 4 and args[:3] == ("php", str(FLEET), "--release"):
                drain_diagnostics(result.stderr)
            return "" if visible else result.stdout if raw else result.stdout.decode().strip()
        except (OSError, subprocess.SubprocessError) as exc:
            raise Blocked(command_error(args, exc)) from exc

    def git(self, *args):
        return self.command("git", "-C", str(APP), *args)

    def compose(self, *args, data=None, timeout=120):
        return self.command("docker", "compose", "-p", PROJECT, "-f", str(COMPOSE),
                            "--profile", "cutover", "--profile", "worker", *args,
                            data=data, timeout=timeout)

    def inspect_services(self):
        return module("production-target-compose-guard").inspect_running_project()

    def preflight(self):
        require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == HOST,
                "approved_root_aws_target_required")
        require(bool(SHA.fullmatch(self.sha)), "target_sha_invalid")
        require(not MODE.exists() and not MODE.is_symlink(), "ghcr_mode_blocks_source")
        require(self.git("config", "remote.origin.url") == f"git@github-quangit-aws:{self.repository}.git",
                "canonical_aws_git_origin_required")
        require(COMPOSE.is_file() and not COMPOSE.is_symlink(), "canonical_compose_missing")
        st = COMPOSE.stat()
        require(st.st_uid == 0 and not (st.st_mode & 0o022), "canonical_compose_permissions")
        self.old = self.git("rev-parse", "HEAD")
        if self.editor:
            require(self.old == self.sha, "editor_base_changed")
        elif self.rollback_from:
            require(self.old == self.rollback_from and self.sha != self.old, "rollback_context_changed")
            self.git("merge-base", "--is-ancestor", self.sha, self.old)
            self.git("merge-base", "--is-ancestor", self.old, "origin/main")
        else:
            require(self.git("rev-parse", "origin/main") == self.sha, "target_not_current_main")
            self.git("merge-base", "--is-ancestor", self.old, self.sha)
        require(not self.git("status", "--porcelain", "--untracked-files=no"), "dirty_production_source")
        self.git("diff", "--quiet", self.old, self.sha, "--", "docker-compose.yml", "deploy/mongo-init.js")
        self.base = json.loads(COMPOSE.read_text())
        blueprint = json.loads((ROOT / "ops/production/aws-source-compose.json").read_text())
        contract(self.base, blueprint)
        guard = module("production-target-compose-guard")
        live_path, self.states = self.inspect_services()
        require(Path(live_path) == COMPOSE, "unexpected_active_compose_path")
        resolved = json.loads(self.compose("config", "--format", "json"))
        guard.verify_actual(resolved, self.states)
        runtime_semantics(resolved, self.states)
        for name in DATA:
            require(self.states[name]["Image"] == DATA_IMAGES[name], "unreviewed_data_image")
        require(hashlib.sha256(Path(MONGO_INIT).read_bytes()).hexdigest() == MONGO_INIT_HASH,
                "mongo_init_file_changed")
        usage = shutil.disk_usage("/var/lib/docker")
        require(usage.free >= 8 * 1024**3, "docker_free_space_below_8_gib")
        require(os.statvfs("/var/lib/docker").f_favail >= 1000, "docker_free_inodes")
        active = STATE / "state.json"
        last = {}
        if active.exists():
            require(not active.is_symlink() and active.stat().st_uid == 0 and not (active.stat().st_mode & 0o077),
                    "source_state_ownership")
            last = json.loads(active.read_text())
            require(last.get("state") in ("active", "rolled_back"), "unfinished_release_requires_recovery")
        previous = last.get("editor" if last.get("state") == "active" else "previous_editor")
        if previous:
            require(previous.get("base") == self.old and bool(SHA.fullmatch(previous.get("sha", "")))
                    and bool(re.fullmatch(r"[a-f0-9]{64}", previous.get("digest", ""))),
                    "unrecognized_editor_runtime")
            self.previous_editor = previous
        self.running_sha = previous["sha"] if previous else self.old
        for name in APPLICATION:
            env = dict(s.split("=", 1) for s in self.states[name]["Config"]["Env"])
            require(env.get("RELEASE_SHA") == self.running_sha, "runtime_source_sha_mismatch")
            require(env.get("SOURCE_EDITOR_DIGEST", "") == (previous["digest"] if previous else ""),
                    "editor_runtime_digest_mismatch")
        if self.rollback_from:
            require(not previous, "rollback_editor_runtime_active")
        elif self.editor:
            require(self.editor["runtimeSha"] == self.running_sha, "editor_runtime_changed")
            require(not previous or previous["owner"] == self.editor["owner"], "editor_other_workspace_active")
        elif previous:
            require(self.sha != self.old, "editor_changes_not_synced_to_main")
            self.git("diff", "--quiet", previous["sha"], self.sha, "--", *previous["paths"])
        print("PASS: audited AWS source contract, actual image IDs, mounts, MongoDB limits and source identity")

    def traffic_plan(self, analysis):
        # Only the regular CI transaction opts in. Recovery uses the original
        # verified image, never a rollout policy supplied by the candidate.
        if not self.git("ls-tree", self.old, "--", "services/releaseCenter.js"):
            return {}
        code = ('require "/www/server/app-update/production-updates.php";'
                'echo productionSourceIdentity(releaseEvidenceSource())["generation"];')
        generation = self.command("php", "-r", code)
        require(re.fullmatch(r"[a-f0-9]{64}", generation), "release_profile_unverified")
        script = ('const m=require("mongoose");(async()=>{await m.connect(process.env.MONGO_URI);'
                  'const d=await m.connection.db.collection("taskcentersettings")'
                  '.findOne({_id:"release:"+process.argv[1]},{projection:{policy:1}});'
                  'const p=d?.policy;process.stdout.write(JSON.stringify([p?.traffic??"standard",'
                  'p?.seconds,p?.samples,p?.cohort]));await m.disconnect()})().catch(()=>process.exit(1))')
        mode, seconds, samples, cohort = json.loads(self.command(
            "docker", "exec", PROJECT + "-app-1", "node", "-e", script, generation, timeout=20))
        if mode == "standard":
            return {}
        require(mode in ("green", "canary") and type(seconds) is int and 10 <= seconds <= 180
                and type(samples) is int and 1 <= samples <= 10000 and cohort in ("admin", "pilot"),
                "release_traffic_policy_invalid")
        groups = analysis.get("groups", {})
        require(groups and not any(groups.get(k) for k in ("migration", "infrastructure"))
                and not self.previous_editor and analysis.get("complete") is True
                and analysis.get("baselineSha") == self.old, "release_parallel_unsafe")
        mem = int(re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text()).group(1))
        require(mem >= 512 * 1024 and shutil.disk_usage(APP).free >= 2**31
                and os.getloadavg()[0] < 2 * (os.cpu_count() or 1), "release_capacity_required")
        return {"ISMD5_TRAFFIC_PLAN": json.dumps({"mode": mode, "target": self.sha, "baseline": self.old,
                 "seconds": seconds, "samples": samples, "cohort": cohort})}

    def fleet_gate(self):
        mode = ("editor-local",) if self.editor else ()
        if getattr(self, "traffic", None):
            gate = json.loads(self.command("php", str(FLEET), "--gate", *mode, extra_env=self.traffic))
            peers = gate.get("peers")
            require(gate.get("parallelReady") is True and isinstance(peers, list) and 1 <= len(peers) <= 100
                    and all(re.fullmatch(r"[0-9a-f]{24}", p) for p in peers), "healthy_peer_required")
            self.checkpoint_peers = peers
        else:
            self.command("php", str(FLEET), "--gate", *mode)

    def recheck(self):
        self.fleet_gate()
        if self.editor:
            require(self.git("rev-parse", "HEAD") == self.sha, "editor_base_changed")
        elif self.rollback_from:
            require(self.git("rev-parse", "HEAD") == self.rollback_from, "rollback_context_changed")
            self.git("fetch", "origin", "main")
            self.git("merge-base", "--is-ancestor", self.rollback_from, "origin/main")
            self.verify_rollback_source(self.sha)
        else:
            self.git("fetch", "origin", "main")
            require(self.git("rev-parse", "origin/main") == self.sha, "main_changed_before_activation")
        require(json.loads(COMPOSE.read_text()) == self.base, "compose_changed_before_activation")
        for name, state in self.states.items():
            actual = json.loads(self.command("docker", "inspect", PROJECT + "-" + name + "-1"))[0]
            require(actual["Id"] == state["Id"] and actual["Image"] == state["Image"],
                    "runtime_changed_before_activation")

    def reserve(self):
        self.lease = uuid.uuid4().hex
        payload = {"id": self.lease, "owner": self.sha[:32], "purpose": "deploy",
                   "diskBytes": 2147483648, "memoryBytes": 0, "ttlSeconds": DEPLOY_CAPACITY_TTL}
        # The deployed helper can still be the old 1-hour version. Execute just
        # the capacity operation from the verified controller's Git object in a
        # private temporary directory; the active helper/state are not replaced.
        source_sha = self.rollback_from or self.sha
        content = self.command("git", "-C", str(APP), "show",
                               source_sha + ":scripts/admin-operations-agent.php", raw=True)
        with tempfile.TemporaryDirectory(prefix="aws-capacity-") as temporary:
            helper = Path(temporary) / ADMIN_OPERATIONS.name
            atomic(helper, content)
            receipt = json.loads(self.command("php", str(helper), "admin-operations",
                                              "capacity-reserve", data=json.dumps(payload).encode()))
        require(isinstance(receipt, dict) and receipt.get("id") == self.lease
                and receipt.get("owner") == self.sha[:32] and receipt.get("purpose") == "deploy"
                and type(receipt.get("expiresAtUnix")) is int
                and receipt["expiresAtUnix"] >= time.time() + DEPLOY_CAPACITY_TTL - 90,
                "deployment_capacity_lease_unverified")

    def release_capacity(self):
        if not getattr(self, "lease", None):
            return
        try:
            active = STATE / "state.json"
            current = json.loads(active.read_text()) if active.exists() else {}
            require(isinstance(current, dict), "invalid_release_state")
            if current and current.get("state") not in ("active", "rolled_back"):
                return
            self.command("php", str(ADMIN_OPERATIONS), "admin-operations", "capacity-release",
                         data=json.dumps({"id": self.lease, "owner": self.sha[:32]}).encode())
        except (Blocked, OSError, ValueError):
            # A lease expires on its own. Cleanup must not hide a failed build
            # or report failure after the candidate was activated and verified.
            print("WARN: build capacity cleanup failed; lease expires automatically", file=sys.stderr)

    def image(self):
        tag = "ismd5-aws-source:" + self.sha
        found = self.command("docker", "image", "ls", "--quiet", tag)
        if not found:
            source = STATE / ("source-" + self.sha)
            require(not source.exists(), "source_stage_collision")
            source.mkdir(mode=0o700)
            archive = STATE / ("source-" + self.sha + ".tar")
            self.command("git", "-C", str(APP), "archive", "--format=tar", "--output=" + str(archive), self.sha)
            try:
                self.command("tar", "-xf", str(archive), "-C", str(source))
                self.command("docker", "build", "--progress=plain", "--build-arg", "RELEASE_SHA=" + self.sha,
                             "--label", "org.opencontainers.image.revision=" + self.sha,
                             "--label", f"org.opencontainers.image.source=https://github.com/{self.repository}",
                             "-t", tag, str(source), timeout=1200, visible=True)
            finally:
                archive.unlink(missing_ok=True)
                shutil.rmtree(source)
        info = json.loads(self.command("docker", "image", "inspect", tag))[0]
        labels = info["Config"].get("Labels") or {}
        env = dict(s.split("=", 1) for s in info["Config"]["Env"])
        require(labels.get("org.opencontainers.image.revision") == self.sha
                and labels.get("org.opencontainers.image.source") == f"https://github.com/{self.repository}"
                and env.get("RELEASE_SHA") == self.sha, "built_source_identity_mismatch")
        require(info["Config"].get("User") == "node", "built_image_must_be_nonroot")
        require(info.get("Architecture") == "amd64" and info.get("Os") == "linux", "built_platform_mismatch")
        image = info["Id"]
        self.command("docker", "run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL",
                     "--security-opt", "no-new-privileges", "--memory", "512m", image,
                     "npm", "run", "check:deploy", timeout=120)
        self.command("docker", "run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL",
                     "--security-opt", "no-new-privileges", "--memory", "512m", image,
                     "node", "scripts/ci/assistant-image-smoke.cjs", self.sha, timeout=30)
        print("PASS: exact-source image built and deploy sanity verified")
        print("PASS: all packaged assistant runbooks, source hashes and key-free search in the actual image")
        return image

    def editor_image(self, receipt):
        worktree = EDITOR_STATE / ("tree-" + receipt)
        require(worktree.resolve() == worktree and worktree.stat().st_uid == 0,
                "editor_worktree_untrusted")
        sha = self.editor["sha"]
        require(self.git("rev-parse", sha + "^") == self.sha
                and self.command("git", "-C", str(worktree), "rev-parse", "HEAD") == sha,
                "editor_snapshot_not_based_on_current_checkout")
        changed = self.git("diff", "--no-renames", "--name-only", self.sha, sha).splitlines()
        require(changed and set(changed) == set(self.editor["paths"]), "editor_snapshot_manifest_mismatch")
        with tempfile.TemporaryDirectory(prefix="editor-source-", dir=STATE) as scratch:
            directory = Path(scratch)
            source = directory / "source"
            source.mkdir()
            archive = directory / "source.tar"
            self.git("archive", "--format=tar", "--output=" + str(archive), sha)
            with archive.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            self.editor["digest"] = digest
            self.command("tar", "-xf", str(archive), "-C", str(source))
            (source / ".editor-base.json").write_text(json.dumps(self.editor["originals"]))
            (source / ".editor-base.json").chmod(0o644)
            tag = "ismd5-editor-local:" + sha
            self.command("docker", "build", "--progress=plain", "--build-arg", "RELEASE_SHA=" + sha,
                         "--build-arg", "SOURCE_EDITOR_BASE_SHA=" + self.sha,
                         "--build-arg", "SOURCE_EDITOR_DIGEST=" + digest,
                         "--label", "io.ismd5.editor.source=" + digest, "-t", tag, str(source),
                         timeout=1200, visible=True)
            info = json.loads(self.command("docker", "image", "inspect", tag))[0]
            env = dict(item.split("=", 1) for item in info["Config"]["Env"])
            require(env.get("RELEASE_SHA") == sha and env.get("SOURCE_EDITOR_BASE_SHA") == self.sha
                    and env.get("SOURCE_EDITOR_DIGEST") == digest
                    and info["Config"].get("User") == "node" and info.get("Os") == "linux"
                    and info.get("Architecture") == "amd64", "editor_image_identity_invalid")
            image = info["Id"]
            self.command("docker", "run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL",
                         "--security-opt", "no-new-privileges", "--memory", "512m", image,
                         "npm", "run", "check:deploy", timeout=120, visible=True)
            self.git("update-ref", "refs/ismd5/editor/" + receipt, sha)
            return image

    def prepare_journal(self, image, sha):
        for name in APPLICATION:
            self.command("docker", "image", "inspect", self.states[name]["Image"])
        peers = getattr(self, "checkpoint_peers", None)
        capture = ('api.createFleetCheckpoint(' + json.dumps(peers) + ')' if peers else
                   'api.create({pruneAfter:false,reason:"before-aws-source-release"})')
        backup_code = (
            'const m=require("mongoose");(async()=>{await m.connect(process.env.MONGO_URI);'
            'await require("./services/config").load();const api=require("./services/backup");const b=await '
            + capture + ';'
            'if(!b.id)throw Error("backup_missing");const t=Date.now();const v=await api.inspect(b.id);'
            'if(!v.restorable||!v.filesRestorable||!v.checksummed)throw Error("backup_not_verified");'
            'await m.disconnect();'
            'const receipt=JSON.stringify({id:b.id,createdAt:b.createdAt,checksummed:true,filesVerified:true,'
            'metrics:{...b.timings,savedBytes:b.savedBytes,verifyMs:Date.now()-t,sourceBytes:b.source?.bytes,filesBytes:b.files?.bytes,'
            'mongoBytes:b.database?.collections?.reduce((s,c)=>s+c.bytes,0),collections:b.database?.collections?.length}});'
            f'process.stdout.write("\\n"+{json.dumps(BACKUP_RECEIPT_PREFIX)}+receipt+"\\n",()=>process.exit(0));'
            '})().catch(()=>process.exit(1));'
        )
        try:
            output = self.command("docker", "exec", "-i", PROJECT + "-app-1", "node", "-",
                                  data=backup_code.encode(), timeout=300)
        except Blocked as exc:
            if str(exc) != "command_failed:docker":
                raise
            code = "docker_backup_timeout" if isinstance(exc.__cause__, subprocess.TimeoutExpired) else "docker_backup_failed"
            raise Blocked(code) from exc
        receipts = [
            line[len(BACKUP_RECEIPT_PREFIX):] for line in output.splitlines()
            if line.startswith(BACKUP_RECEIPT_PREFIX)
        ]
        require(len(receipts) == 1 and len(receipts[0]) <= 4096, "verified_backup_receipt_invalid")
        try:
            backup = json.loads(receipts[0])
        except ValueError as exc:
            raise Blocked("verified_backup_receipt_invalid") from exc
        require(isinstance(backup, dict) and isinstance(backup.get("id"), str)
                and bool(backup["id"].strip()) and backup.get("checksummed") is True
                and backup.get("filesVerified") is True, "verified_backup_required")
        if isinstance(backup.get("metrics"), dict):
            metrics({key: backup["metrics"].get(key) for key in ("mongoMs", "sourceMs", "filesAndHashMs",
                     "verifyMs", "sourceBytes", "filesBytes", "mongoBytes", "collections", "savedBytes")})
        if re.fullmatch(r"[0-9T.Z-]{10,64}", backup["id"]):
            self.backup_id = backup["id"]
        directory = STATE / (sha + "-" + uuid.uuid4().hex)
        directory.mkdir(mode=0o700)
        atomic(directory / "compose.before.json", COMPOSE.read_bytes())
        atomic(directory / "migrations.before", self.migration_manifest(self.old), 0o644)
        control = directory / "controller"
        for relative in ("scripts/ci/aws-source-release.py", "scripts/ci/production-compose-template.py",
                         "scripts/ci/production-target-compose-guard.py", "scripts/code-editor-baseline-migrate.js",
                         "scripts/release-scope.php", "ops/production/aws-source-compose.json"):
            dest = control / relative
            dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            atomic(dest, (ROOT / relative).read_bytes())
        saved = directory / "helpers"
        saved.mkdir(mode=0o700)
        absent = []
        for name in (*HELPERS, *HELPER_STATE):
            path = HOST_UPDATE / name
            require(not path.is_symlink(), "helper_symlink")
            if path.exists():
                # Staging the public verifier must not overwrite the rollback baseline.
                payload = self.baseline_verifier if name == "verify-release-ci.php" and self.baseline_verifier else path.read_bytes()
                atomic(saved / name, payload, path.stat().st_mode & 0o777)
            else:
                absent.append(name)
        self.journal = {"directory": str(directory), "old_sha": self.old, "sha": sha,
                        "old_images": {name: self.states[name]["Image"] for name in APPLICATION},
                        "data_ids": {name: self.states[name]["Id"] for name in DATA},
                        "image": image, "backup": backup, "lease": self.lease, "helper_absent": absent}
        if self.editor:
            self.journal["editor"] = {key: self.editor[key] for key in ("owner", "sha", "base", "digest", "paths")}
        if self.previous_editor:
            self.journal["previous_editor"] = self.previous_editor
        self.journal["old_runtime_sha"] = self.running_sha or self.old
        progress = progress_receipt()
        if progress and progress[1] == sha:
            self.journal["productionAttempt"] = {
                "runId": progress[2], "attempt": progress[3], "repository": self.repository,
                "repositoryId": repository_id()}
        if self.recovery:
            self.recovery.arm(self.journal)
        return self.journal

    def mark(self, journal, state):
        value = {**journal, "state": state, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        # The primary pointer is the commit point. No exception after a terminal
        # publication may route a healthy, committed release back into rollback.
        atomic(STATE / "state.json", json.dumps(value).encode())
        try:
            atomic(Path(journal["directory"]) / "state.json", json.dumps(value).encode())
        except OSError:
            print("WARN: recovery journal mirror unavailable", file=sys.stderr)
        print("AWS_SOURCE_RELEASE_STATE " + state)

    def fleet(self, action):
        mode = ("historical",) if self.rollback_from and action == "end" else ()
        with ExitStack() as cleanup:
            if action == "begin":
                # The old helper may enforce a 120-second inner drain. The
                # verified candidate's compatible common helper is needed for
                # this very release, not just after activation. The durable
                # journal already saved the original; restore it immediately
                # after the hook (and via recovery if interrupted).
                self.stage_fleet_drain_helper(cleanup)
            print("AWS_FLEET_RELEASE " + action + " timeout_seconds=" + str(FLEET_RELEASE_TIMEOUT), flush=True)
            result = self.command("php", str(FLEET), "--release", action, *mode,
                         timeout=FLEET_RELEASE_TIMEOUT,
                         extra_env={"ISMD5_FLEET_RELEASE_DRAIN_SECONDS": str(FLEET_DRAIN_TIMEOUT),
                                    **getattr(self, "traffic", {})})
            if action == "end" and getattr(self, "traffic", None):
                proof = json.loads(result).get("promotion", {})
                require(proof.get("percent") == 100 and proof.get("target") == self.sha,
                        "release_promotion_unverified")
                metrics({key: proof.get(key) for key in ("stages", "greenRequests", "blueRequests",
                                                         "greenErrors", "blueErrors", "switchMs")})
        if action == "begin" and not self.rollback_from and not self.editor:
            # A long drain must not deploy an already superseded main tip.
            self.git("fetch", "origin", "main")
            require(self.git("rev-parse", "origin/main") == self.sha, "main_changed_before_activation")

    def stage_fleet_drain_helper(self, cleanup):
        target = HOST_UPDATE / "vps-host-common.php"
        metadata = target.lstat()
        require(stat.S_ISREG(metadata.st_mode) and metadata.st_uid == os.geteuid()
                and not (metadata.st_mode & 0o022), "fleet_drain_helper_untrusted")
        source_sha = self.rollback_from or self.sha
        content = self.command("git", "-C", str(APP), "show",
                               source_sha + ":scripts/vps-host-common.php", raw=True)
        previous = target.read_bytes()
        if content != previous:
            cleanup.callback(atomic, target, previous, stat.S_IMODE(metadata.st_mode))
            atomic(target, content, stat.S_IMODE(metadata.st_mode))

    def migration_manifest(self, sha):
        manifest = []
        for file in self.git("ls-tree", "-r", "--name-only", sha, "migrations").splitlines():
            name = Path(file).stem
            if re.fullmatch(r"\d{8}[_-][a-zA-Z0-9_-]+", name) and file.endswith(".js"):
                raw = self.command("git", "-C", str(APP), "show", sha + ":" + file, raw=True)
                manifest.append(name + " " + hashlib.sha256(raw).hexdigest())
        return ("\n".join(manifest) + "\n").encode()

    def verify_rollback_source(self, sha):
        result = self.command("php", "-r", '''
            require $argv[1];
            try {
                $source = json_decode($argv[3], true, 16, JSON_THROW_ON_ERROR);
                releaseRollbackStatus($argv[2], $source);
                echo "passed";
            } catch (ProductionUpdateFailure $error) {
                echo $error->reason;
            }
            ''', str(HOST_UPDATE / "verify-release-ci.php"), sha, self.rollback_source, timeout=60)
        require(result == "passed", "rollback_evidence_changed")

    def verify_rollback_migrations(self):
        try:
            self.compose("exec", "-T", "app", "node", "scripts/check-migration-rollback.js", "/dev/stdin",
                         data=self.migration_manifest(self.sha), timeout=90)
        except Blocked as exc:
            raise Blocked("rollback_migration_incompatible") from exc

    def stop_worker(self):
        self.compose("stop", "vps-manager")

    def editor_baseline(self):
        try:
            self.command("docker", "exec", "-i", PROJECT + "-app-1", "node", "-",
                         data=(ROOT / "scripts/code-editor-baseline-migrate.js").read_bytes(), timeout=120)
        except Blocked as exc:
            if str(exc) != "command_failed:docker":
                raise
            raise Blocked("docker_editor_baseline_failed") from exc

    def checkout(self, sha):
        # Preserve readable tracked modes even under restrictive SSH umasks.
        previous = os.umask(0o022)
        try:
            self.git("reset", "--hard", sha)
            entries = self.git("ls-files", "-s", "-z").encode()
            for entry in entries.split(b"\0"):
                if not entry:
                    continue
                meta, name = entry.split(b"\t", 1)
                mode = meta.split(b" ", 1)[0]
                if mode in (b"100644", b"100755"):
                    path = APP / os.fsdecode(name)
                    require(not path.is_symlink(), "tracked_source_symlink")
                    os.chmod(path, 0o644 if mode == b"100644" else 0o755)
        finally:
            os.umask(previous)

    def activate_compose(self, image):
        retire_observation = not self.rollback_from and not self.editor
        proposed = candidate(self.base, image, retire_observation, self.page_mode)
        scope(self.base, proposed, image, retire_observation, self.page_mode)
        if self.page_mode == "rw":
            prepare_error_pages()
        atomic(COMPOSE, json.dumps(proposed, indent=2).encode())

    def start(self, service):
        require(service in APPLICATION, "database_start_forbidden")
        self.compose("up", "-d", "--no-deps", "--no-build", "--pull", "never", service)

    def ready(self, service, sha):
        for _ in range(90):
            state = json.loads(self.command("docker", "inspect", PROJECT + "-" + service + "-1"))[0]
            if state.get("State", {}).get("Health", {}).get("Status") == "healthy":
                if service == "app":
                    labels = state.get("Config", {}).get("Labels") or {}
                    if labels.get("com.ismd5.private-readiness", labels.get("com.quangit.private-readiness")) == "1":
                        self.command("docker", "exec", state["Id"], "node", "scripts/internal-readiness.js", sha)
                    else:
                        # The recovery journal can still point to a pre-socket image.
                        code = ('fetch("http://127.0.0.1:3000/api/system/ready").then(async r=>{const j=await r.json();'
                                'if(!r.ok||!j.ready||j.release?.releaseSha!==process.argv[1])process.exit(1)})'
                                '.catch(()=>process.exit(1))')
                        self.command("docker", "exec", state["Id"], "node", "-e", code, sha)
                return
            time.sleep(2)
        raise Blocked("candidate_readiness_timeout:" + service)

    def verify(self, image, sha):
        for service in APPLICATION:
            self.ready(service, sha)
            c = json.loads(self.command("docker", "inspect", PROJECT + "-" + service + "-1"))[0]
            require(c["Image"] == image, "application_image_mismatch")
        for service in DATA:
            c = json.loads(self.command("docker", "inspect", PROJECT + "-" + service + "-1"))[0]
            require(c["Id"] == self.journal["data_ids"][service], "data_container_was_recreated")
        for image_id in self.journal["old_images"].values():
            self.command("docker", "image", "inspect", image_id)
        guard = module("production-target-compose-guard")
        path, states = self.inspect_services()
        require(Path(path) == COMPOSE, "active_compose_path_changed")
        resolved = json.loads(self.compose("config", "--format", "json"))
        guard.verify_actual(resolved, states)
        runtime_semantics(resolved, states)
        scope(self.base, json.loads(COMPOSE.read_text()), image, not self.rollback_from and not self.editor, self.page_mode)
        if self.page_mode == "rw":
            self.command("docker", "exec", PROJECT + "-app-1", "node", "-e",
                         "const s=require('./services/errorPageStorage');(async()=>{const d=await s.inspect();"
                         "for(const code of s.codes)if(!(await s.page(code,d)).exists)process.exit(1)"
                         "})().catch(()=>process.exit(1))", timeout=15)
        require(self.git("rev-parse", "HEAD") == (self.sha if self.editor else sha), "checkout_runtime_mismatch")
        if self.editor:
            for service in APPLICATION:
                env = dict(item.split("=", 1) for item in states[service]["Config"]["Env"])
                require(env.get("SOURCE_EDITOR_DIGEST") == self.editor["digest"], "editor_runtime_digest_mismatch")
        print("PASS: application image/readiness and unchanged MongoDB/Redis container IDs and all mounts")

    def release_scope(self):
        return json.loads(self.command(
            "php", str(ROOT / "scripts/release-scope.php"), "analyze",
            str(APP), self.old, self.sha, str(repository_id()), timeout=28))

    def scope_runtime(self, sha):
        return json.loads(self.command(
            "php", str(ROOT / "scripts/release-scope.php"), "observe", sha, timeout=25))

    def scope_result(self, phase, analysis, evidence=None, performed=False):
        result = {key: analysis[key] for key in
                  ("baselineSha", "targetSha", "policyVersion", "analysisHash", "counts", "requiredActions")
                  if key in analysis}
        result.update(deploymentPerformed=performed, repository=self.repository)
        if performed and getattr(self, "backup_id", None):
            result["backupId"] = self.backup_id
        if evidence:
            result["runtime"] = evidence
        update_progress(phase, (evidence or {}).get("reason") or analysis.get("reason"), result)

    def smoke(self, sha):
        if getattr(self, "traffic", None):
            # Probe the candidate directly while regular clients still use Blue.
            # No customer accounts, mutations or credentials are required.
            check = """
            (async()=>{
              // Exercise the existing maintenance authentication lane without an authenticated session.
              const get=path=>fetch("http://127.0.0.1:3000"+path,
                {redirect:"manual",headers:{cookie:"maintenance_admin=1"},signal:AbortSignal.timeout(5000)});
              const health=await get("/api/system/health");
              if(!health.ok||(await health.json()).release?.releaseSha!==process.argv[1])throw Error();
              const csrf=await get("/api/system/csrf-token");
              if(!csrf.ok||!(await csrf.json()).data?.csrfToken)throw Error();
              if(!(await get("/api/auth/login/methods")).ok)throw Error();
              if(![401,403].includes((await get("/api/auth/me")).status))throw Error();
              const asset=await get("/js/scripts.js");
              if(!asset.ok||!(await asset.text()).includes("window.App"))throw Error();
              const io=await get("/socket.io/?EIO=4&transport=polling");
              const hello=await io.text();
              if(!io.ok||hello[0]!=="0"||!JSON.parse(hello.slice(1)).sid)throw Error();
            })().catch(()=>process.exit(1));
            """
            self.command("docker", "exec", PROJECT + "-app-1", "node", "-e", check, sha, timeout=40)
        self.compose("exec", "-T", "app", "node", "scripts/release-smoke.js", "deploy-check", "--sha", sha,
                     timeout=300)
        print("PASS: runtime and required live provider smoke")

    def stage_public_ci_verifier(self, cleanup):
        require(self.repository == os.environ.get("UPDATE_GITHUB_REPOSITORY") and repository_id() > 0 and os.environ.get("ISMD5_DEPLOY_WORKFLOW") == "1"
                and os.environ.get("ISMD5_CI_VERIFIED_SHA") == self.sha,
                "public_source_context_rejected")
        self.baseline_verifier = (HOST_UPDATE / "verify-release-ci.php").read_bytes()
        self.switch_ci_verifier(cleanup, verify_sha=self.sha)
        self.public_recovery_source = self.sha

    def switch_ci_verifier(self, cleanup, verify_sha=None):
        target = HOST_UPDATE / "verify-release-ci.php"
        source = ROOT / "scripts/verify-release-ci.php"
        metadata = target.lstat()
        require(stat.S_ISREG(metadata.st_mode) and metadata.st_uid == os.geteuid()
                and not (metadata.st_mode & 0o022) and source.is_file() and not source.is_symlink(),
                "public_source_verifier_untrusted")
        if verify_sha:
            self.command("php", str(source), verify_sha)
        # Fleet calls the installed helper while the release lock is held.
        cleanup.callback(atomic, target, target.read_bytes(), stat.S_IMODE(metadata.st_mode))
        atomic(target, source.read_bytes())

    def public_recovery_env(self, journal):
        return {
            "ISMD5_PUBLIC_RECOVERY_TARGET": journal["sha"],
            "ISMD5_PUBLIC_RECOVERY_SOURCE": self.public_recovery_source,
        }

    def prepare_public_recovery(self, source_sha, journal):
        require(self.repository == os.environ.get("UPDATE_GITHUB_REPOSITORY") and repository_id() > 0 and bool(SHA.fullmatch(source_sha))
                and self.git("rev-parse", "origin/main") == source_sha,
                "public_recovery_context_rejected")
        for relative in ("scripts/ci/aws-source-release.py", "scripts/ci/production-target-compose-guard.py",
                         "scripts/ci/production-compose-template.py", "scripts/verify-release-ci.php",
                         "ops/production/aws-source-compose.json"):
            path = ROOT / relative
            require(path.is_file() and not path.is_symlink() and
                    path.read_bytes() == self.command("git", "-C", str(APP), "show",
                                                      source_sha + ":" + relative, raw=True),
                    "public_recovery_source_mismatch")
        self.public_recovery_source = source_sha
        # Recheck historical evidence before stopping services during manual recovery.
        self.command("php", str(ROOT / "scripts/verify-release-ci.php"), journal["old_sha"],
                     extra_env=self.public_recovery_env(journal))

    def finish_recovery_fleet(self, journal):
        if not self.public_recovery_source or journal.get("previous_editor"):
            self.fleet("end")
            return
        # The baseline helper was restored with the other helpers. Give only
        # the Fleet recovery call the new verifier, then restore the old copy.
        with ExitStack() as cleanup:
            self.switch_ci_verifier(cleanup)
            self.command("php", str(FLEET), "--release", "end", timeout=FLEET_RELEASE_TIMEOUT,
                         extra_env=self.public_recovery_env(journal))

    def docker_helper_sources(self):
        # Read the dispatcher and its dependencies from the same verified commit.
        def source(name):
            return self.command("git", "-C", str(APP), "show", self.sha + ":scripts/" + name, raw=True)

        agent = source("update-agent.php")
        files = {"update-agent.php": agent}
        paths = self.git("ls-tree", "-r", "--name-only", self.sha, "scripts").splitlines()
        for name in DOCKER_HELPERS:
            if "scripts/" + name not in paths:
                # A rollback may predate a helper, but its dispatcher must agree.
                require(name.encode() not in agent, "docker_helper_missing")
                files[name] = None
                continue
            files[name] = source(name)
            if name.endswith(".py"):
                ast.parse(files[name])
        return files

    def install_helpers(self):
        require(bool(SHA.fullmatch(self.sha)) and self.git("rev-parse", "HEAD") == self.sha,
                "helper_source_release_mismatch")
        ast.parse((APP / "scripts/nginx-manager-host.py").read_text())
        ast.parse((APP / "scripts/admin-disk-usage.py").read_text())
        if not self.rollback_from and not self.editor:
            # Provision before publishing the new Fleet generator. A rollback may
            # target a release that predates this installer.
            try:
                self.command("/usr/bin/python3", "-I", str(APP / "standalone-installer/nginx_update.py"),
                             timeout=660, visible=True)
            except Blocked as error:
                raise Blocked("nginx_update_provision_failed") from error
            if Path("/var/lib/quangit-vpn/owner").is_file():
                self.command("/usr/bin/python3", "-I", str(APP / "standalone-installer/vpn_host.py"),
                             "refresh", PROJECT, timeout=90)
        docker_sources = self.docker_helper_sources()
        for name in HELPERS:
            content = docker_sources[name] if name in docker_sources else (APP / "scripts" / name).read_bytes()
            if content is None:
                (HOST_UPDATE / name).unlink(missing_ok=True)
            else:
                atomic(HOST_UPDATE / name, content, 0o644 if name.endswith(".cjs") else 0o600)
        atomic(HOST_UPDATE / "nginx-manager-release", (self.sha + "\n").encode())
        atomic(HOST_UPDATE / "deploy.sh", (APP / "deploy.sh").read_bytes(), 0o700)
        atomic(HOST_UPDATE / "fleet-storage.Dockerfile",
               (APP / "deploy/Dockerfile.fleet-storage").read_bytes())
        result = json.loads(self.command("/usr/bin/python3", str(HOST_UPDATE / "nginx-manager-host.py"),
                                         "--provision", timeout=120))
        require(result.get("version") == 1 and result.get("status") in ("provisioned", "disabled"),
                "nginx_policy_provision_failed")
        prefix = "ismd5-profile-cleanup"
        legacy = "quangit-profile-cleanup"
        if (SYSTEMD_DIR / (legacy + ".timer")).is_file():
            require(not (SYSTEMD_DIR / (prefix + ".timer")).exists(), "ambiguous_profile_timer")
            prefix = legacy
        for suffix in (".service", ".timer"):
            content = (APP / "scripts" / ("ismd5-profile-cleanup" + suffix)).read_bytes()
            atomic(SYSTEMD_DIR / (prefix + suffix), content.replace(b"ismd5-profile-cleanup.", prefix.encode() + b"."), 0o644)
        self.command("systemctl", "daemon-reload")
        self.command("systemctl", "enable", "--now", prefix + ".timer")
        self.restart_watch()

    def restart_watch(self):
        watch = "quangit-fleet-watch.service" if Path("/var/lib/quangit-fleet").is_dir() else "ismd5-fleet-watch.service"
        if subprocess.run(["systemctl", "is-active", "--quiet", watch],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            self.command("systemctl", "restart", watch)

    def restore(self, journal):
        if self.recovery and journal.get("guard"):
            self.traffic = {}
            self.recovery.recover(journal, self.recovery.mode(), inline=True)
            return
        self.restore_writers(journal)
        self.finish_recovery_fleet(journal)
        self.mark(journal, "rolled_back")
        print("PASS: old source, exact images and Compose restored without database recreation or rebuild")

    def restore_writers(self, journal):
        self.traffic = {}
        self.mark(journal, "recovery_required")
        # Stop BOTH new writers before consulting actual database migration history.
        self.compose("stop", "app", "vps-manager")
        directory = Path(journal["directory"])
        require(directory.parent == STATE and not directory.is_symlink(), "recovery_journal_path_invalid")
        for name, image in journal["old_images"].items():
            require(name in APPLICATION and bool(IMAGE.fullmatch(image)), "old_image_identity_invalid")
            self.command("docker", "image", "inspect", image)
        try:
            self.compose("run", "--rm", "--no-deps", "-T", "-v",
                         str(directory / "migrations.before") + ":/tmp/migrations.before:ro", "app",
                         "node", "scripts/check-migration-rollback.js", "/tmp/migrations.before", timeout=90)
        except Blocked as exc:
            if journal.get("guard"):
                raise Blocked("recovery_migration_incompatible") from exc
            raise
        old_compose = json.loads((directory / "compose.before.json").read_text())
        self.base = old_compose
        self.journal = journal
        self.checkout(journal["old_sha"])
        atomic(COMPOSE, (directory / "compose.before.json").read_bytes())
        for path in (directory / "helpers").iterdir():
            require(path.name in (*HELPERS, *HELPER_STATE) and not path.is_symlink(),
                    "recovery_helper_invalid")
            atomic(HOST_UPDATE / path.name, path.read_bytes(), path.stat().st_mode & 0o777)
        for name in journal.get("helper_absent", []):
            require(name in (*HELPERS, *HELPER_STATE), "recovery_helper_invalid")
            path = HOST_UPDATE / name
            require(not path.is_symlink(), "recovery_helper_symlink")
            path.unlink(missing_ok=True)
        self.start("app")
        previous_runtime = journal.get("old_runtime_sha", journal["old_sha"])
        self.ready("app", previous_runtime)
        self.start("vps-manager")
        self.ready("vps-manager", previous_runtime)
        for name in APPLICATION:
            c = json.loads(self.command("docker", "inspect", PROJECT + "-" + name + "-1"))[0]
            require(c["Image"] == journal["old_images"][name], "restored_image_mismatch")
        for name in DATA:
            c = json.loads(self.command("docker", "inspect", PROJECT + "-" + name + "-1"))[0]
            require(c["Id"] == journal["data_ids"][name], "recovery_data_identity_mismatch")
        self.restart_watch()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", required=True)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--preflight", action="store_true")
    modes.add_argument("--editor-local", metavar="RECEIPT")
    modes.add_argument("--recover", action="store_true", help="Restore only the root-owned interrupted release")
    modes.add_argument("--rollback-from", metavar="RUNTIME_SHA")
    parser.add_argument("--rollback-source")
    parser.add_argument("--public-recovery-source", metavar="MAIN_SHA",
                        help="Verified current main SHA supplying this Public recovery controller")
    args = parser.parse_args()
    require(args.public_recovery_source is None or args.recover, "public_recovery_context_rejected")
    require(bool(args.rollback_from) == bool(args.rollback_source), "rollback_context_changed")
    os.umask(0o077)
    require(bool(SHA.fullmatch(args.target)), "target_sha_invalid")
    lock_fd = os.open("/tmp/quangit-deploy.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(lock_fd, "r+") as lock, ExitStack() as maintenance, ExitStack() as cleanup:
        require(os.fstat(lock.fileno()).st_uid == 0, "deployment_lock_owner")
        # A read-only watchdog observation can briefly own the lock. Only a live
        # verified dispatch may wait, and it must repeat admission once acquired.
        deadline = time.monotonic() + (35 if progress_receipt() and not args.recover else 0)
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError as exc:
                if time.monotonic() >= deadline:
                    raise Blocked("deployment_already_running") from exc
                time.sleep(1)
        runtime = Production(args.target)
        runtime.lock_fd = lock.fileno()
        if args.rollback_from:
            runtime.rollback_from = args.rollback_from
            runtime.rollback_source = args.rollback_source
            runtime.preflight()
            runtime.verify_rollback_source(runtime.rollback_from)
            runtime.verify_rollback_source(args.target)
            # Historical controllers require the old read-only bind on their next preflight.
            target = json.loads(runtime.git("show", args.target + ":ops/production/aws-source-compose.json"))
            mounts = target["services"]["app"]["volumes"]
            runtime.page_mode = "ro" if any(m.endswith(":" + PAGE_TARGET + ":ro") for m in mounts) else "rw"
            runtime.fleet_gate()
            try:
                runtime.reserve()
                maintenance.enter_context(production_update())
                rollout(runtime, runtime.image(), args.target)
            finally:
                runtime.release_capacity()
            print("AWS_SOURCE_ROLLBACK_PASS " + args.target)
            return
        if args.recover:
            require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == HOST,
                    "approved_root_aws_target_required")
            require(not MODE.exists() and not MODE.is_symlink(), "ghcr_mode_blocks_source")
            pointer = STATE / "state.json"
            require(pointer.is_file() and not pointer.is_symlink() and pointer.stat().st_uid == 0
                    and not (pointer.stat().st_mode & 0o077), "recovery_pointer_ownership")
            journal = json.loads(pointer.read_text())
            require(journal.get("sha") == args.target and journal.get("state") in
                    ("transitioning", "recovery_required"), "interrupted_release_not_found")
            require(bool(SHA.fullmatch(journal.get("old_sha", ""))), "recovery_old_sha_invalid")
            directory = Path(journal["directory"])
            require(directory.parent == STATE and re.fullmatch(args.target + r"-[a-f0-9]{32}", directory.name)
                    and not directory.is_symlink() and directory.stat().st_uid == 0,
                    "recovery_directory_ownership")
            for service in DATA:
                c = json.loads(runtime.command("docker", "inspect", PROJECT + "-" + service + "-1"))[0]
                require(c["Id"] == journal["data_ids"][service], "recovery_data_changed")
            if journal.get("guard"):
                require(args.public_recovery_source and not journal.get("rollback"), "public_recovery_context_rejected")
                require(runtime.git("rev-parse", "origin/main") == args.public_recovery_source,
                        "public_recovery_context_rejected")
                runtime.recovery = module("aws-source-recovery").Recovery(sys.modules[__name__], runtime)
            if journal.get("rollback") is True:
                require(not args.public_recovery_source and isinstance(journal.get("rollbackSource"), dict)
                        and journal.get("old_runtime_sha") == journal["old_sha"], "rollback_context_changed")
                runtime.rollback_from = journal["old_sha"]
                runtime.rollback_source = json.dumps(journal["rollbackSource"])
                runtime.verify_rollback_source(runtime.rollback_from)
            elif args.public_recovery_source:
                runtime.prepare_public_recovery(args.public_recovery_source, journal)
            maintenance.enter_context(production_update())
            runtime.restore(journal)
            runtime.lease = journal.get("lease")
            runtime.release_capacity()
            return
        if args.editor_local:
            receipt = args.editor_local
            require(re.fullmatch(r"[a-f0-9]{24}", receipt) and os.geteuid() == 0
                    and socket.gethostname().split(".")[0] == HOST, "editor_release_target_invalid")
            def read_receipt(suffix):
                file = EDITOR_STATE / (receipt + suffix)
                require(file.is_file() and not file.is_symlink() and file.stat().st_uid == 0
                        and not (file.stat().st_mode & 0o077), "editor_receipt_untrusted")
                return json.loads(file.read_text())
            details = read_receipt(".json")
            submission = read_receipt(".input")
            require(details.get("mode") == "apply" and details.get("status") == "deploying"
                    and details.get("baseSha") == args.target and bool(SHA.fullmatch(details.get("sha", "")))
                    and submission.get("runTests") is True and details.get("tests") == "passed",
                    "editor_checks_receipt_mismatch")
            runtime.editor = {"base": args.target, "sha": details["sha"], "owner": submission["owner"],
                              "runtimeSha": submission["runtimeSha"],
                              "paths": [file["path"] for file in submission["files"]],
                              "originals": {file["path"]: file["beforeHash"] for file in submission["files"]}}
            runtime.preflight()
            runtime.fleet_gate()
            STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
            require(not STATE.is_symlink() and STATE.stat().st_uid == 0
                    and not (STATE.stat().st_mode & 0o077), "source_state_directory_ownership")
            try:
                runtime.reserve()
                maintenance.enter_context(production_update())
                image = runtime.editor_image(receipt)
                journal = rollout(runtime, image, details["sha"])
                print("EDITOR_LOCAL_DEPLOY_PASS " + journal["editor"]["digest"], flush=True)
            finally:
                runtime.release_capacity()
            return
        if (not args.preflight and os.environ.get("ISMD5_CI_PUBLIC_SOURCE") == "true"
                and os.environ.get("ISMD5_DEPLOY_WORKFLOW") == "1" and progress_receipt()
                and os.geteuid() == 0 and socket.gethostname().split(".")[0] == HOST):
            runtime.recovery = module("aws-source-recovery").Recovery(sys.modules[__name__], runtime)
            runtime.recovery.wait_for_turn(lock)
        runtime.preflight()
        if args.preflight:
            return
        if os.environ.get("ISMD5_CI_PUBLIC_SOURCE") == "true":
            runtime.stage_public_ci_verifier(cleanup)
        runtime.command("php", str(HOST_UPDATE / "verify-release-ci.php"), args.target)
        analysis = runtime.release_scope()
        decision = analysis["state"]
        if decision not in ("UP_TO_DATE", "NO_APP_CHANGES", "UPDATE_AVAILABLE"):
            runtime.scope_result("scope_blocked", analysis)
            raise Blocked("release_scope_" + analysis["reason"])
        if decision in ("UP_TO_DATE", "NO_APP_CHANGES"):
            evidence = runtime.scope_runtime(runtime.old)
            require(evidence["state"] == "VERIFIED" and evidence["deployedSha"] == runtime.old
                    and not runtime.previous_editor, "release_scope_runtime_not_verified")
            require(runtime.git("rev-parse", "HEAD") == runtime.old
                    and runtime.git("rev-parse", "origin/main") == args.target, "release_scope_snapshot_changed")
            if decision == "UP_TO_DATE":
                runtime.smoke(args.target)
            runtime.scope_result(decision.lower(), analysis, evidence)
            return
        if runtime.recovery:
            if runtime.previous_editor:
                runtime.recovery = None
            else:
                runtime.recovery.admit(analysis)
        runtime.page_mode = "rw"
        runtime.traffic = runtime.traffic_plan(analysis)
        runtime.fleet_gate()
        STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
        require(not STATE.is_symlink() and STATE.stat().st_uid == 0
                and not (STATE.stat().st_mode & 0o077), "source_state_directory_ownership")
        try:
            runtime.reserve()
            maintenance.enter_context(production_update())
            update_progress("building_image")
            capacity_preview(runtime)
            with Observation():
                image = runtime.image()
                if runtime.recovery:
                    runtime.recovery.install()
                rollout(runtime, image, args.target)
            # Rollout verified readiness and installed the target's helpers.
            cleanup.pop_all()
        finally:
            runtime.release_capacity()
        # Fleet may still be converging after primary activation. Keep the
        # verified activation distinct from the observation of the whole Fleet.
        try:
            evidence = runtime.scope_runtime(args.target)
        except (Blocked, ValueError):
            evidence = {"state": "UNKNOWN", "reason": "runtime_evidence_unavailable"}
        verified = evidence["state"] == "VERIFIED" and evidence.get("image") == image
        if not verified:
            evidence.update(state="UNKNOWN", reason=evidence.get("reason") or "application_image_mismatch",
                            verifiedAt=None)
        evidence["image"] = image
        phase = "deployed" if verified else "post_verification_pending"
        runtime.scope_result(phase, analysis, evidence, performed=True)
    print("AWS_SOURCE_DEPLOY_PASS " + args.target)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Controlled errors only; never stringify Docker output/Compose/env/secrets.
        code = str(exc) if isinstance(exc, Blocked) else type(exc).__name__
        phase, result = "deployment_failed", None
        try:
            receipt = json.loads((STATE / "state.json").read_text())
            progress = progress_receipt()
            source = receipt.get("productionAttempt") or {}
            # A retry of the same commit must never inherit a previous
            # attempt's successful rollback or checkpoint.
            if (progress and receipt.get("sha") == progress[1] and source.get("runId") == progress[2]
                    and source.get("attempt") == progress[3] and source.get("repositoryId") == repository_id()
                    and receipt.get("state") in ("rolled_back", "recovery_required")):
                phase = receipt["state"]
                code = (receipt.get("failure") or {}).get("reason", code)
                baseline = receipt.get("old_runtime_sha")
                result = {"repository": source["repository"], "baselineSha": baseline, "targetSha": progress[1]}
                checkpoint = (receipt.get("backup") or {}).get("id")
                if isinstance(checkpoint, str) and re.fullmatch(r"[0-9T.Z-]{10,64}", checkpoint):
                    result["backupId"] = checkpoint
                if phase == "rolled_back":
                    # rollback() records this phase only after both readiness
                    # probes, exact image checks and the Fleet finish gate.
                    result["runtime"] = {"state": "VERIFIED", "deployedSha": baseline,
                                         "image": receipt["old_images"]["app"], "verifiedAt": receipt["at"]}
        except (OSError, ValueError):
            pass
        if not code.startswith("release_scope_") or code in (
                "release_scope_runtime_not_verified", "release_scope_snapshot_changed"):
            update_progress(phase, code, result)
        print("BLOCKED: AWS source release: " + code, file=sys.stderr)
        sys.exit(1)
