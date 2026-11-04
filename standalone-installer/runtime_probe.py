#!/usr/bin/env python3
"""Read-only, allowlisted diagnostics for the disposable CI app container.

Never emit response bodies, Docker health output, environment, or raw logs.
The URL is fixed to the CI loopback listener and redirects are not followed.
"""
import json
import errno
import http.client
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

URL = "http://127.0.0.1:39080/api/system/ready"
CHECKS = {
    "mongodb": {"up", "down"},
    "migrations": {"compatible", "migration_pending", "migration_running",
                   "migration_checksum_drift", "migration_maintenance_required",
                   "migration_check_failed", "migration_startup", "worker_shutdown"},
    "node": {"serving", "draining"},
    "addons": {"ready", "not_initialized", "unavailable", "stale", "stopped"},
    "realtime": {"up", "down"},
}
EVENTS = {"cache.initialized", "realtime.cluster_initialized", "database.connected",
          "server.started", "server.startup_failed", "process.uncaught_exception",
          "process.unhandled_rejection", "addon.reconcile_failed"}


def readiness_summary(status, body, expected_sha=None):
    result = {"http_status": status, "ready": False, "checks": {}}
    if expected_sha is not None:
        result["release_matches"] = False
    try:
        data = json.loads(body)
    except (ValueError, TypeError, UnicodeError):
        return result
    if not isinstance(data, dict):
        return result
    result["ready"] = data.get("ready") is True
    release = data.get("release")
    if expected_sha is not None and isinstance(release, dict):
        result["release_matches"] = bool(re.fullmatch(r"[a-f0-9]{40}", expected_sha)) and release.get("releaseSha") == expected_sha
    checks = data.get("checks")
    if isinstance(checks, dict):
        for key, allowed in CHECKS.items():
            if key in checks:
                value = checks[key]
                result["checks"][key] = value if isinstance(value, str) and value in allowed else "unknown"
    return result


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def accepted(result):
    checks = result.get("checks", {})
    return (result.get("http_status") == 200 and result.get("ready") is True
            and result.get("release_matches") is True
            and all(checks.get(key) == value for key, value in {
                "mongodb": "up", "migrations": "compatible", "node": "serving", "addons": "ready"}.items())
            and checks.get("realtime", "up") == "up")


def probe_http(expected_sha=None):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(URL, timeout=3) as response:
            return readiness_summary(response.status, response.read(16384), expected_sha)
    except urllib.error.HTTPError as error:
        return readiness_summary(error.code, error.read(16384), expected_sha)
    except (OSError, ValueError) as error:
        result = readiness_summary(0, b"", expected_sha)
        reason = getattr(error, "reason", error)
        result["transport"] = ({errno.ECONNREFUSED: "refused", errno.ECONNRESET: "reset",
                                errno.ETIMEDOUT: "timeout"}.get(getattr(reason, "errno", None))
                               or ("timeout" if isinstance(reason, TimeoutError)
                                   else "disconnected" if isinstance(reason, http.client.RemoteDisconnected)
                                   else "unavailable"))
        return result


def probe_internal(container, expected_sha):
    script = """fetch('http://127.0.0.1:3000/api/system/ready',
      {redirect:'manual',signal:AbortSignal.timeout(3000)})
      .then(async r=>process.stdout.write(JSON.stringify({status:r.status,body:(await r.text()).slice(0,16384)})))
      .catch(()=>process.stdout.write(JSON.stringify({status:0,body:''})))"""
    response = subprocess.run(["docker", "exec", container, "node", "-e", script],
                              capture_output=True, text=True, timeout=8, check=True)
    data = json.loads(response.stdout)
    status = data.get("status")
    return readiness_summary(status if type(status) is int and 0 <= status <= 599 else 0,
                             data.get("body"), expected_sha)


def log_summary(raw):
    seen = set()
    for line in raw.splitlines():
        try:
            event = json.loads(line)
        except (ValueError, TypeError):
            continue
        if isinstance(event, dict) and isinstance(event.get("message"), str) and event["message"] in EVENTS:
            seen.add(event["message"])
    return sorted(seen)


def container_summary(state):
    status = state.get("Status")
    health = state.get("Health") or {}
    health_status = health.get("Status")
    streak = health.get("FailingStreak")
    return {
        "state": status if status in {"created", "running", "paused", "restarting", "removing", "exited", "dead"} else "unknown",
        "health": health_status if health_status in {"starting", "healthy", "unhealthy"} else "unknown",
        "failing_streak": streak if type(streak) is int and 0 <= streak <= 100000 else None,
    }


def main():
    result = {"http": probe_http(os.environ.get("SOURCE_SHA", ""))}
    try:
        state = subprocess.run(["docker", "inspect", "--format", "{{json .State}}", sys.argv[1]],
                               capture_output=True, text=True, timeout=10, check=True)
        result["container"] = container_summary(json.loads(state.stdout))
        if result["container"]["state"] == "running":
            result["internal_http"] = probe_internal(sys.argv[1], os.environ.get("SOURCE_SHA", ""))
        logs = subprocess.run(["docker", "logs", "--tail", "1000", sys.argv[1]],
                              capture_output=True, text=True, timeout=10, check=True)
        result["events"] = log_summary(logs.stdout + "\n" + logs.stderr)
    except (subprocess.SubprocessError, ValueError, OSError, IndexError, TypeError, AttributeError):
        result["diagnostics"] = "unavailable"
    print("APP_READINESS_DIAGNOSTICS=" + json.dumps(result, sort_keys=True))
    if "--check" in sys.argv:
        container = result.get("container", {})
        return 0 if (accepted(result["http"]) and container.get("state") == "running"
                     and container.get("health") == "healthy") else 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
