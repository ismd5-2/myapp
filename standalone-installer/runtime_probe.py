#!/usr/bin/env python3
"""Read-only, allowlisted diagnostics for the disposable CI app container.

Never emit response bodies, Docker health output, environment, or raw logs.
The URL is fixed to the CI loopback listener and redirects are not followed.
"""
import json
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


def readiness_summary(status, body):
    result = {"http_status": status, "ready": False, "checks": {}}
    try:
        data = json.loads(body)
    except (ValueError, TypeError, UnicodeError):
        return result
    if not isinstance(data, dict):
        return result
    result["ready"] = data.get("ready") is True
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


def probe_http():
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(URL, timeout=3) as response:
            return readiness_summary(response.status, response.read(16384))
    except urllib.error.HTTPError as error:
        return readiness_summary(error.code, error.read(16384))
    except (OSError, ValueError):
        return readiness_summary(0, b"")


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
    result = {"http": probe_http()}
    try:
        state = subprocess.run(["docker", "inspect", "--format", "{{json .State}}", sys.argv[1]],
                               capture_output=True, text=True, timeout=10, check=True)
        result["container"] = container_summary(json.loads(state.stdout))
        logs = subprocess.run(["docker", "logs", "--tail", "1000", sys.argv[1]],
                              capture_output=True, text=True, timeout=10, check=True)
        result["events"] = log_summary(logs.stdout + "\n" + logs.stderr)
    except (subprocess.SubprocessError, ValueError, OSError, IndexError, TypeError, AttributeError):
        result["diagnostics"] = "unavailable"
    print("APP_READINESS_DIAGNOSTICS=" + json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
