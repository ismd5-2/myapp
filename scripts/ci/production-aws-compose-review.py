#!/usr/bin/env python3
"""Review live AWS Compose data-plane against secret-free source blueprint.

This tool is strictly read-only. A structural REVIEW PASS never authorizes
deployment; ADMISSION requires immutable OCI refs and no staging bind mounts.
It does not log application env values or access Docker outside live mode.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys

PROJECT = "quangitpro"
SERVICES = {"app", "vps-manager", "mongodb", "redis"}
VOLUMES = {
    "addons_data", "avatars_data", "backups_data", "custom_code_data",
    "mongo_config_data", "mongodb_data", "redis_data", "site_uploads_data",
}
SOURCE_COMPOSE = "/srv/quangit-production-candidate/compose.json"
PRODUCTION_CHECKOUT = "/www/wwwroot/quangit.pro"
PLACEHOLDER = lambda key: "$" + "{" + key + ":?required}"
IMAGES = {
    "app": PLACEHOLDER("QUANGIT_APP_IMAGE"),
    "vps-manager": PLACEHOLDER("QUANGIT_APP_IMAGE"),
    "mongodb": PLACEHOLDER("QUANGIT_MONGO_IMAGE"),
    "redis": PLACEHOLDER("QUANGIT_REDIS_IMAGE"),
}
MOUNTS = {
    "/app/nginx-error-pages": ("/www/wwwroot/quangit.pro/error-pages", True),
    "/app/locales/runtime": ("/www/wwwroot/quangit.pro/locales/runtime", False),
    "/run/secrets/system_update_key": ("/www/server/app-update/id_ed25519", True),
    "/opt/app/mongo-init.js": ("<REVIEW_ONLY_EXTERNAL_INIT>", True),
}
OCI = re.compile(r"^[a-z0-9][a-z0-9._:/-]+@sha256:[a-f0-9]{64}$")


class ContractError(Exception):
    pass


def data(path: str) -> dict:
    value = json.loads(Path(path).read_text())
    if not isinstance(value, dict):
        raise ContractError("expected Compose JSON object")
    return value


def check_contract(source: dict, template: dict, admission: bool = False) -> None:
    if source.get("name") != PROJECT or template.get("name") != PROJECT:
        raise ContractError("production Compose project identity mismatch")
    if set(source) != {"name", "services", "volumes"} or set(template) != {"name", "services", "volumes"}:
        raise ContractError("unexpected top-level Compose fields")
    if set(source["services"]) != SERVICES or set(template["services"]) != SERVICES:
        raise ContractError("unexpected production service inventory")
    if set(source["volumes"]) != VOLUMES or source["volumes"] != template["volumes"]:
        raise ContractError("named data volumes diverge from the reviewed blueprint")
    for name in sorted(SERVICES):
        real = source["services"][name]
        expected = template["services"][name]
        if set(real) != set(expected):
            raise ContractError("service field inventory differs for " + name)
        if expected["image"] != IMAGES[name]:
            raise ContractError("review blueprint has non-placeholder image: " + name)
        if not isinstance(real.get("image"), str) or not real["image"]:
            raise ContractError("missing runtime image: " + name)
        if admission and not OCI.fullmatch(real["image"]):
            raise ContractError("live image is not pinned to a verified OCI manifest: " + name)
        for key in set(real) - {"image", "environment", "volumes"}:
            if real[key] != expected[key]:
                raise ContractError("service data-plane field mismatch: " + name + "." + key)
        vars_live = real.get("environment", {})
        vars_example = expected.get("environment", {})
        if not isinstance(vars_live, dict) or not isinstance(vars_example, dict):
            raise ContractError("unrecognized environment type: " + name)
        if set(vars_live) != set(vars_example):
            raise ContractError("environment key inventory differs for " + name)
        for key in vars_live:
            if vars_example[key] != PLACEHOLDER(key):
                raise ContractError("blueprint environment value is not externalized: " + name)
        mounts_real = real.get("volumes", [])
        mounts_example = expected.get("volumes", [])
        if len(mounts_real) != len(mounts_example):
            raise ContractError("persistent mount inventory differs for " + name)
        for old, new in zip(mounts_real, mounts_example):
            if not isinstance(old, str) or not isinstance(new, str):
                raise ContractError("unsupported mount encoding")
            if new[0] != "$":
                if old != new:
                    raise ContractError("named persistent volume or mount changed for " + name)
                continue
            fragments = old.split(":")
            if len(fragments) not in (2,3):
                raise ContractError("unsupported mount format: " + name)
            host, target = fragments[:2]
            readonly = len(fragments) == 3 and fragments[2] == "ro"
            spec = MOUNTS.get(target)
            if not spec or spec[1] != readonly:
                raise ContractError("unapproved bind mount target or access mode: " + name)
            if spec[0] == "<REVIEW_ONLY_EXTERNAL_INIT>":
                if not host.startswith("/") or not host.endswith("/deploy/mongo-init.js"):
                    raise ContractError("unrecognized MongoDB init file mount")
                if admission and ("/staging/" in host or "/migration-" in host):
                    raise ContractError("MongoDB init bind still uses temporary migration staging")
            elif os.path.normpath(host) != spec[0]:
                raise ContractError("unexpected host bind source: " + name)
            if not new.endswith(":" + target + (":ro" if readonly else "")):
                raise ContractError("review blueprint bind target mismatch: " + name)
    if source["services"]["app"]["image"] != source["services"]["vps-manager"]["image"]:
        raise ContractError("App and Worker no longer share an image")
    nofile = source["services"]["mongodb"].get("ulimits", {}).get("nofile", {})
    if int(nofile.get("soft", 0)) < 65536 or int(nofile.get("hard", 0)) < 65536:
        raise ContractError("MongoDB file descriptor safety limit weakened")


def inspect_live() -> tuple[dict, dict, dict]:
    if subprocess.check_output(["hostname"],text=True,timeout=6).strip() != "ip-172-31-31-107":
        raise ContractError("not the approved AWS target")
    source = data(SOURCE_COMPOSE)
    try:
        config = subprocess.check_output(
            ["docker","compose","-f",SOURCE_COMPOSE,"--profile","cutover","--profile","worker","config","--format","json"],
            stderr=subprocess.DEVNULL,timeout=30
        )
        resolved = json.loads(config)
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        raise ContractError("read-only Docker Compose inspection failed") from exc
    spec = importlib.util.spec_from_file_location(
        "existing_production_target_guard",
        Path(__file__).with_name("production-target-compose-guard.py"),
    )
    if spec is None or spec.loader is None:
        raise ContractError("required prior target guard unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    path, containers = module.inspect_running_project()
    if os.path.realpath(path) != os.path.realpath(SOURCE_COMPOSE):
        raise ContractError("running containers use an unexpected Compose file")
    module.verify_actual(resolved, containers)
    for service in SERVICES:
        if containers[service]["Config"]["Labels"].get("com.docker.compose.project") != PROJECT:
            raise ContractError("runtime service project identity mismatch")
    return source, resolved, containers


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--blueprint",required=True)
    modes = p.add_mutually_exclusive_group(required=True)
    modes.add_argument("--fixture-runtime")
    modes.add_argument("--review-live",action="store_true")
    modes.add_argument("--admission-live",action="store_true")
    args = p.parse_args()
    try:
        template = data(args.blueprint)
        if args.fixture_runtime:
            check_contract(data(args.fixture_runtime), template)
            print("PASS: offline Compose fixture only; NOT deployment-certified")
            return 0
        source, _resolved, _containers = inspect_live()
        check_contract(source, template, admission=args.admission_live)
        if args.admission_live:
            print("PASS: AWS data-plane structure and immutable image reference admission")
            print("NOTE: independent signature and CI gates are still required")
        else:
            print("PASS: live AWS data-plane matches secret-free blueprint; REVIEW ONLY")
            print("NOT DEPLOYMENT-CERTIFIED: migrated images and temporary DB bind require remediation")
        return 0
    except (ContractError, OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        print("BLOCKED: AWS production data-plane guard: " + str(exc),file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
