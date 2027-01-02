#!/usr/bin/env python3
"""Create a secret-free, NON-DEPLOYABLE REVIEW TEMPLATE from a resolved Compose.

This program only reads a Compose JSON snapshot and writes an inert draft.
It does not contact Docker, GitHub or production services. The generated
template requires separate credential provisioning, digest pinning and
acceptance testing; it is NEVER a deploy authorization.
"""
from __future__ import annotations

import argparse
import copy
import json
import os
from pathlib import Path
import re
import sys

SERVICES = ("app", "vps-manager", "mongodb", "redis")
PROJECT = "quangitpro"
ALLOWED_SERVICE_KEYS = frozenset((
    "image", "command", "depends_on", "environment", "extra_hosts",
    "healthcheck", "init", "logging", "ports", "profiles", "restart",
    "security_opt", "ulimits", "volumes",
))
BIND_TARGETS = {
    "/app/nginx-error-pages": ("${ISMD5_APP_ROOT:?required}/error-pages", False),
    "/app/locales/runtime": ("${ISMD5_APP_ROOT:?required}/locales/runtime", False),
    "/run/secrets/system_update_key": ("${ISMD5_UPDATE_KEY_FILE:?required}", True),
    "/opt/app/mongo-init.js": ("${ISMD5_MONGO_INIT_FILE:?required}", True),
}
OBSERVATION_TARGET = "/run/ismd5-ci-observation"
OBSERVATION_MOUNT = "/var/lib/ismd5-ci-observation:" + OBSERVATION_TARGET + ":ro"
OBSERVATION_ENV = {
    "CI_COORDINATOR_OBSERVE": "true",
    "CI_COORDINATOR_SNAPSHOT": OBSERVATION_TARGET + "/snapshot.json",
    "CI_COORDINATOR_PUBLIC_KEY": OBSERVATION_TARGET + "/coordinator.pub",
}
TASK_JOURNAL_TARGET = "/run/ismd5-task-journal"
TASK_JOURNAL_SERVICES = ("app", "vps-manager")
TASK_JOURNAL_MOUNTS = (
    "/var/lib/ismd5-task-journal/events:" + TASK_JOURNAL_TARGET + ":rw",
    "/var/lib/ismd5-task-journal/hmac-key:/run/secrets/task_journal_hmac_key:ro",
)
TASK_JOURNAL_ENV = {
    "TASK_JOURNAL_PATH": TASK_JOURNAL_TARGET + "/intents.ndjson",
    "TASK_JOURNAL_HMAC_KEY_FILE": "/run/secrets/task_journal_hmac_key",
    "TASK_JOURNAL_EXTERNAL_VOLUME": "true",
}
CRAWLER_CONTROL_SOURCE = "/var/lib/ismd5-website-crawler/control"
CRAWLER_CONTROL_TARGET = "/crawler-control"
CRAWLER_CONTROL_MOUNT = f"{CRAWLER_CONTROL_SOURCE}:{CRAWLER_CONTROL_TARGET}:ro"
CRAWLER_ENV_PREFIX = "WEBSITE_CRAWLER_CHROMIUM_"
CRAWLER_SOCKET_KEY = CRAWLER_ENV_PREFIX + "SOCKET"
CRAWLER_SOCKET = CRAWLER_CONTROL_TARGET + "/chromium.sock"
CRAWLER_USERS_KEY = CRAWLER_ENV_PREFIX + "USERS"
ZALO_SCAN_KEY = "ZALO_MCP_CLAMD_SOCKET"
ZALO_SCAN_SOCKET = "/run/clamav/clamd.ctl"
ZALO_SCAN_MOUNT = "/run/clamav:/run/clamav:ro"
REALTIME_ENV = {"REALTIME_APPS_HOST": "rt.quangit.pro"}
REALTIME_MOUNTS = (
    "/var/lib/quangit-realtime/core:/run/realtime:rw",
    "/run/quangit-realtime-ops:/run/realtime-ops:ro",
)
IMAGE_VARS = {
    "app": "${ISMD5_APP_IMAGE:?required}",
    "vps-manager": "${ISMD5_APP_IMAGE:?required}",
    "mongodb": "${ISMD5_MONGO_IMAGE:?required}",
    "redis": "${ISMD5_REDIS_IMAGE:?required}",
}
ALLOWED_TOP_LEVEL = {"name", "services", "volumes"}


class TemplateError(Exception):
    pass


def without_ci_observation(app: dict) -> dict:
    """Recognize the approved app-only overlay before comparing the base contract."""
    variables = app.get("environment", {})
    mounts = app.get("volumes", [])
    if not isinstance(variables, dict) or not isinstance(mounts, list):
        return app
    if not OBSERVATION_ENV.keys() & variables.keys() and OBSERVATION_MOUNT not in mounts:
        return app
    if mounts.count(OBSERVATION_MOUNT) != 1 or any(variables.get(key) != value for key, value in OBSERVATION_ENV.items()):
        raise TemplateError("invalid CI observation overlay")
    return {
        **app,
        "environment": {key: value for key, value in variables.items() if key not in OBSERVATION_ENV},
        "volumes": [mount for mount in mounts if mount != OBSERVATION_MOUNT],
    }


def canonical_overlays(services: dict) -> dict:
    """Validate old installations without rewriting their live bind mounts."""
    result = copy.deepcopy(services)
    for writers, mounts, variables in (
        (("app",), (OBSERVATION_MOUNT,), OBSERVATION_ENV),
        (TASK_JOURNAL_SERVICES, TASK_JOURNAL_MOUNTS, TASK_JOURNAL_ENV),
        (("app",), (CRAWLER_CONTROL_MOUNT,), {}),
    ):
        mapped = {value.replace("ismd5", "quangit"): value for value in mounts}
        legacy = {key: val.replace("ismd5", "quangit") for key, val in variables.items()}
        if not any(isinstance(result[name].get("volumes"), list) and
                   any(old in result[name]["volumes"] for old in mapped) for name in writers):
            continue
        for name in writers:
            service = result[name]
            volumes = service.get("volumes")
            env = service.get("environment")
            if (not isinstance(volumes, list) or not isinstance(env, dict)
                    or any(volumes.count(old) != 1 or new in volumes for old, new in mapped.items())
                    or any(env.get(key) != val for key, val in legacy.items())):
                raise TemplateError("mixed or incomplete legacy overlay")
            service["volumes"] = [mapped.get(v, v) if isinstance(v, str) else v for v in volumes]
            env.update(variables)
    return result


def without_task_journal(services: dict) -> dict:
    """Accept the fixed private journal overlay only on both application writers."""
    for name in TASK_JOURNAL_SERVICES:
        service = services[name]
        if not isinstance(service.get("environment"), dict) or not isinstance(service.get("volumes"), list):
            raise TemplateError("invalid task journal service")

    def present(service):
        return any(key.startswith("TASK_JOURNAL_") for key in service["environment"]) or any(
            mount in service["volumes"] for mount in TASK_JOURNAL_MOUNTS
        )

    if not any(present(services[name]) for name in TASK_JOURNAL_SERVICES):
        return services

    result = dict(services)
    for name in TASK_JOURNAL_SERVICES:
        service = services[name]
        variables = service["environment"]
        mounts = service["volumes"]
        if {key: value for key, value in variables.items() if key.startswith("TASK_JOURNAL_")} != TASK_JOURNAL_ENV or any(
            mounts.count(mount) != 1 for mount in TASK_JOURNAL_MOUNTS
        ):
            raise TemplateError("invalid task journal overlay")
        result[name] = {
            **service,
            "environment": {key: value for key, value in variables.items() if key not in TASK_JOURNAL_ENV},
            "volumes": [mount for mount in mounts if mount not in TASK_JOURNAL_MOUNTS],
        }
    return result

def without_crawler_pilot(app: dict) -> dict:
    """Recognize the fixed, app-only Chromium pilot for one account."""
    variables = app["environment"]
    mounts = app["volumes"]
    pilot = {key: value for key, value in variables.items() if key.startswith(CRAWLER_ENV_PREFIX)}
    if not pilot and CRAWLER_CONTROL_MOUNT not in mounts:
        return app
    user = pilot.get(CRAWLER_USERS_KEY)
    if (set(pilot) != {CRAWLER_SOCKET_KEY, CRAWLER_USERS_KEY}
            or pilot.get(CRAWLER_SOCKET_KEY) != CRAWLER_SOCKET
            or not isinstance(user, str) or not re.fullmatch(r"[a-f0-9]{24}", user)
            or mounts.count(CRAWLER_CONTROL_MOUNT) != 1):
        raise TemplateError("invalid Website Crawler pilot overlay")
    return {
        **app,
        "environment": {key: value for key, value in variables.items() if key not in pilot},
        "volumes": [mount for mount in mounts if mount != CRAWLER_CONTROL_MOUNT],
    }


def without_zalo_scanner(app: dict) -> dict:
    """The combined app runs both HTTP staging and Zalo delivery."""
    variables, mounts = app["environment"], app["volumes"]
    if ZALO_SCAN_KEY not in variables and ZALO_SCAN_MOUNT not in mounts:
        return app
    if variables.get(ZALO_SCAN_KEY) != ZALO_SCAN_SOCKET or mounts.count(ZALO_SCAN_MOUNT) != 1:
        raise TemplateError("invalid Zalo scanner overlay")
    return {
        **app,
        "environment": {k: v for k, v in variables.items() if k != ZALO_SCAN_KEY},
        "volumes": [m for m in mounts if m != ZALO_SCAN_MOUNT],
    }


def without_realtime_pilot(app: dict) -> dict:
    """Validate the exact single-host app sockets before comparing the base blueprint."""
    variables, mounts = app["environment"], app["volumes"]
    pilot = {k: v for k, v in variables.items() if k.startswith("REALTIME_APPS_")}
    if not pilot and not any(m in mounts for m in REALTIME_MOUNTS):
        return app
    if pilot != REALTIME_ENV or any(mounts.count(m) != 1 for m in REALTIME_MOUNTS):
        raise TemplateError("invalid Realtime pilot overlay")
    return {
        **app,
        "environment": {k: v for k, v in variables.items() if k not in pilot},
        "volumes": [m for m in mounts if m not in REALTIME_MOUNTS],
    }


def mika_gateway(variables: dict) -> str | None:
    """Accept only an app-side pilot for one device through the private Docker gateway."""
    pilot = {key: value for key, value in variables.items() if key.startswith("MIKA_")}
    if not pilot:
        return None
    raw = pilot.get("MIKA_ENDPOINTS")
    if (set(pilot) != {"MIKA_ENABLED", "MIKA_ENDPOINTS"} or pilot["MIKA_ENABLED"] != "1"
            or not isinstance(raw, str) or len(raw) > 128):
        raise TemplateError("invalid Mika pilot overlay")
    # Require a canonical document. Reject duplicate keys, alternate transports and credentials.
    try:
        routes = json.loads(raw)
    except ValueError:
        raise TemplateError("invalid Mika pilot overlay") from None
    if not isinstance(routes, dict) or len(routes) != 1:
        raise TemplateError("invalid Mika pilot overlay")
    device, route = next(iter(routes.items()))
    gateway = route.get("ip") if isinstance(route, dict) else None
    if (not re.fullmatch(r"[a-f0-9]{24}", device) or not isinstance(gateway, str)
            or not re.fullmatch(r"172\.(?:1[6-9]|2[0-9]|3[01])\.0\.1", gateway)
            or raw != json.dumps({device: {"ip": gateway, "port": 8765, "vpn": True}}, separators=(",", ":"))):
        raise TemplateError("invalid Mika pilot overlay")
    return gateway


def without_mika_pilot(app: dict) -> dict:
    variables = app["environment"]
    if mika_gateway(variables) is None:
        return app
    return {**app, "environment": {k: v for k, v in variables.items() if k not in ("MIKA_ENABLED", "MIKA_ENDPOINTS")}}


def transform(source: dict) -> dict:
    if not isinstance(source, dict) or set(source) != ALLOWED_TOP_LEVEL:
        raise TemplateError("unexpected Compose top-level keys")
    if source.get("name") != PROJECT:
        raise TemplateError("unexpected production project")
    services = source.get("services")
    if not isinstance(services, dict) or set(services) != set(SERVICES):
        raise TemplateError("unexpected service inventory")
    services = without_task_journal(canonical_overlays(services))
    services = {**services, "app": without_crawler_pilot(without_ci_observation(services["app"]))}
    services["app"] = without_mika_pilot(services["app"])
    services["app"] = without_realtime_pilot(services["app"])
    services["app"] = without_zalo_scanner(services["app"])
    source = {**source, "services": services}
    defs = source.get("volumes")
    if not isinstance(defs, dict) or not defs:
        raise TemplateError("missing named volume declarations")
    if services["app"].get("image") != services["vps-manager"].get("image"):
        raise TemplateError("app/worker source images differ; explicit migration required")
    out = copy.deepcopy(source)
    env_values = []
    for name in SERVICES:
        live = services[name]
        dst = out["services"][name]
        if set(live) - ALLOWED_SERVICE_KEYS:
            raise TemplateError("unrecognized service fields: " + name)
        if not isinstance(live.get("image"), str) or not live["image"]:
            raise TemplateError("missing image reference: " + name)
        dst["image"] = IMAGE_VARS[name]
        variables = live.get("environment", {})
        if not isinstance(variables, dict):
            raise TemplateError("unrecognized environment format")
        for var, value in variables.items():
            if not re.fullmatch(r"[A-Z_][A-Z0-9_]*", var):
                raise TemplateError("unsupported env key")
            if value is None:
                raise TemplateError("undefined environment value")
            if str(value):
                env_values.append((var, str(value)))
            # Values are never written; every key requires provisioning.
            dst["environment"][var] = "${" + var + ":?required}"
        mounts = live.get("volumes", [])
        if not isinstance(mounts, list):
            raise TemplateError("unrecognized volumes")
        generated = []
        for m in mounts:
            if not isinstance(m, str):
                raise TemplateError("unrecognized mount syntax")
            parts = m.split(":")
            if len(parts) not in (2, 3) or not parts[1].startswith("/"):
                raise TemplateError("invalid volume source/target")
            src, target = parts[:2]
            readonly = len(parts) == 3 and parts[2] == "ro"
            if len(parts) == 3 and parts[2] != "ro":
                raise TemplateError("unsupported volume mode")
            if src.startswith("/"):
                expected = BIND_TARGETS.get(target)
                if not expected or expected[1] != readonly:
                    raise TemplateError("unknown or unsafe production bind target")
                src = expected[0]
            elif src not in defs:
                raise TemplateError("undeclared named production volume")
            generated.append(":".join([src, target] + (["ro"] if readonly else [])))
        dst["volumes"] = generated
    if out["services"]["app"]["image"] != out["services"]["vps-manager"]["image"]:
        raise TemplateError("app and worker must use same image")
    limit = out["services"]["mongodb"].get("ulimits", {}).get("nofile", {})
    if int(limit.get("soft", 0)) < 65536 or int(limit.get("hard", 0)) < 65536:
        raise TemplateError("MongoDB nofile=65536 contract missing")
    serialized = json.dumps(out)
    # Avoid embedding long credential-like values outside environment blocks.
    for var, value in env_values:
        # This variable is a container mount *path*, not a PEM/private-key value.
        if var == "UPDATE_SSH_PRIVATE_KEY" and value == "/run/secrets/system_update_key":
            continue
        sensitive = re.search(r"(SECRET|TOKEN|PASS|CREDENTIAL|PRIVATE|KEY|URI|DSN|REDIS_URL)", var)
        if sensitive and len(value) >= 12 and value in serialized:
            raise TemplateError("potential credential leak outside environment field: " + var)
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    try:
        src = Path(args.input)
        dst = Path(args.output)
        if not src.is_file() or dst.exists():
            raise TemplateError("input missing or output already exists")
        source = json.loads(src.read_text())
        transformed = transform(source)
        text = json.dumps(transformed, indent=2, sort_keys=True) + "\n"
        # Refuse unexpected credential leakage through source fields.
        if "PRIVATE KEY" in text or "BEGIN OPENSSH" in text:
            raise TemplateError("credential material in source outside environment")
        oldmask = os.umask(0o077)
        try:
            fd = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w") as handle:
                handle.write(text)
        finally:
            os.umask(oldmask)
        print("DRAFT_TEMPLATE_CREATED: secret-free Compose blueprint; NOT AUTHORIZED FOR DEPLOY")
        print("ENV_KEYS_EXTERNALIZED: " + str(sum(len(x.get("environment", {})) for x in transformed["services"].values())))
        return 0
    except (OSError, ValueError, TypeError, KeyError, TemplateError) as exc:
        print("BLOCKED: " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
