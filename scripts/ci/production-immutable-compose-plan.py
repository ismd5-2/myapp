#!/usr/bin/env python3
"""Generate/review an immutable OCI production Compose *candidate* without deploying.

Source is the secret-free, four-service Compose blueprint already reviewed
against the live AWS data-plane. The generated file retains environment
placeholders and all eight persistent volume definitions. Replacing the
MongoDB image reference or bind source may recreate the DB via Compose even
when the image *bytes* match: this is NEVER an authorized production deploy.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

SOURCE_SHA = "6a204aa0a300935c694afb286788cbf0982087e5"
MONGO_INIT_SHA256 = "ed0d7e128b874bfd84fb92b9cb593f93a77f353c46dc6bc8d17060ab4c780abb"
APP_OCI = "ghcr.io/ismd5/myapp@sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9"
MONGO_OCI = "docker.io/library/mongo@sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4"
REDIS_OCI = "docker.io/library/redis@sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537"
IMAGES = {"app": APP_OCI, "vps-manager": APP_OCI, "mongodb": MONGO_OCI, "redis": REDIS_OCI}
MONGO_INIT_OLD = "${QUANGIT_MONGO_INIT_FILE:?required}:/opt/app/mongo-init.js:ro"
MONGO_INIT_NEW = "${QUANGIT_APP_ROOT:?required}/deploy/mongo-init.js:/opt/app/mongo-init.js:ro"
LIVE_ROOT = Path("/www/wwwroot/quangit.pro")
OLD_STAGING = Path("/root/quangit-migration-20261108/staging/source-config/www/wwwroot/quangit.pro/deploy/mongo-init.js")
EXPECTED_VOLUMES = {
    "addons_data","avatars_data","backups_data","custom_code_data",
    "mongo_config_data","mongodb_data","redis_data","site_uploads_data",
}
# Canonical source JSON SHA, not the raw formatting checksum. Changes to the
# reviewed data-plane contract require a new audited source fingerprint.
AUDITED_BLUEPRINT_SHA256 = "3984c77b8f95a19f763eb5e467ad4aa333b06fb3eae9f17cc617713f2fe52ce0"
REPO_MATCH = re.compile(r"^[a-z0-9][a-z0-9._:/-]+@sha256:[a-f0-9]{64}$")
SECRET_PATTERN = re.compile(r"-----BEGIN|Bearer |(sk_|ghp_)[A-Za-z0-9]{15}",re.I)


class GuardError(Exception):
    pass


def read_json(path: str) -> dict:
    doc = json.loads(Path(path).read_text())
    if not isinstance(doc, dict):
        raise GuardError("expected JSON object")
    return doc


def validate_source(src: dict) -> None:
    if set(src) != {"name","services","volumes"} or src["name"] != "quangitpro":
        raise GuardError("blueprint project/top-level shape drift")
    canonical = json.dumps(src, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()
    if hashlib.sha256(canonical).hexdigest() != AUDITED_BLUEPRINT_SHA256:
        raise GuardError("audited secret-free source Compose blueprint fingerprint mismatch")
    if set(src["services"]) != set(IMAGES) or set(src["volumes"]) != EXPECTED_VOLUMES:
        raise GuardError("unexpected services or persistent volumes")
    if any(definition != {} for definition in src["volumes"].values()):
        raise GuardError("reviewed named volumes must use exact canonical project scoping")
    if src["services"]["mongodb"].get("ulimits",{}).get("nofile") != {"soft":65536,"hard":65536}:
        raise GuardError("MongoDB nofile contract missing")
    if src["services"]["app"].get("ports") != ["127.0.0.1:3000:3000"]:
        raise GuardError("App must be localhost-only")
    if src["services"]["app"].get("profiles") != ["cutover"] or src["services"]["vps-manager"].get("profiles") != ["worker"]:
        raise GuardError("application profile contract changed")
    if src["services"]["mongodb"].get("volumes",[]).count(MONGO_INIT_OLD) != 1:
        raise GuardError("Mongo init blueprint mount was changed")
    for service in ("app","vps-manager"):
        image = src["services"][service].get("image")
        if image != "${QUANGIT_APP_IMAGE:?required}":
            raise GuardError("expected unset application image placeholder")
    if src["services"]["mongodb"].get("image") != "${QUANGIT_MONGO_IMAGE:?required}":
        raise GuardError("unexpected MongoDB image placeholder")
    if src["services"]["redis"].get("image") != "${QUANGIT_REDIS_IMAGE:?required}":
        raise GuardError("unexpected Redis image placeholder")
    env_count = 0
    for name, service in src["services"].items():
        if service.get("build") or service.get("privileged") or service.get("network_mode") == "host":
            raise GuardError("insecure build or privilege in reviewed source: " + name)
        if name in ("mongodb","redis") and service.get("ports"):
            raise GuardError("database service must not publish ports")
        env = service.get("environment",{})
        if not isinstance(env,dict):
            raise GuardError("unexpected environment encoding")
        for key,val in env.items():
            if val != "${" + key + ":?required}":
                raise GuardError("sensitive value is not a placeholder: " + name + "." + key)
            env_count += 1
        for mount in service.get("volumes",[]):
            if not isinstance(mount,str):
                raise GuardError("unexpected mount type")
    if env_count != 137:
        raise GuardError("application environment key inventory drift")
    raw=json.dumps(src,sort_keys=True)
    if SECRET_PATTERN.search(raw):
        raise GuardError("possible embedded credential or key in candidate source")


def generate(source: dict) -> dict:
    validate_source(source)
    candidate = copy.deepcopy(source)
    for name,image in IMAGES.items():
        if not REPO_MATCH.fullmatch(image):
            raise GuardError("untrusted, tag-only OCI image for " + name)
        candidate["services"][name]["image"] = image
    volumes = candidate["services"]["mongodb"]["volumes"]
    volumes[volumes.index(MONGO_INIT_OLD)] = MONGO_INIT_NEW
    assert candidate["volumes"] == source["volumes"], "named volume topology changed"
    assert candidate["services"]["mongodb"]["ulimits"] == source["services"]["mongodb"]["ulimits"]
    return candidate


def verify_candidate(source: dict, candidate: dict) -> None:
    expected = generate(source)
    if candidate != expected:
        raise GuardError("candidate differs from exact immutable blueprint transformation")


def read_safe_host() -> None:
    if subprocess.check_output(["hostname"],text=True,timeout=8).strip() != "ip-172-31-31-107":
        raise GuardError("live review limited to the approved AWS hostname")
    sha = subprocess.check_output(["git","-C",str(LIVE_ROOT),"rev-parse","HEAD"],text=True,timeout=10).strip()
    if sha != SOURCE_SHA:
        raise GuardError("production release SHA changed since review")
    source_file = LIVE_ROOT / "deploy/mongo-init.js"
    for file in (source_file,OLD_STAGING):
        if not file.is_file():
            raise GuardError("Mongo init source or old staging missing")
        if hashlib.sha256(file.read_bytes()).hexdigest() != MONGO_INIT_SHA256:
            raise GuardError("Mongo init source content hash changed")


def main() -> int:
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--blueprint",required=True)
    modes=p.add_mutually_exclusive_group(required=True)
    modes.add_argument("--create-review")
    modes.add_argument("--verify-review")
    modes.add_argument("--aws-readonly-review",action="store_true")
    modes.add_argument("--aws-production-admission",action="store_true")
    args=p.parse_args()
    try:
        source=read_json(args.blueprint)
        candidate=generate(source)
        if args.create_review:
            dst=Path(args.create_review)
            if dst.exists() or dst.is_symlink():
                raise GuardError("refuse overwrite of existing review artifact")
            dst.parent.mkdir(parents=True,exist_ok=True)
            text=json.dumps(candidate,indent=2,sort_keys=True)+"\n"
            if SECRET_PATTERN.search(text):
                raise GuardError("potential secret in generated Compose review")
            fd=os.open(dst,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o644)
            with os.fdopen(fd,"w") as f:
                f.write(text)
            print("PASS: immutable OCI Compose review file created; NOT DEPLOYABLE / NO SECRETS")
        elif args.verify_review:
            verify_candidate(source,read_json(args.verify_review))
            print("PASS: exact immutable OCI Compose transformation; REVIEW ONLY")
        else:
            # Review the actual AWS live data-plane only after confirming
            # release and file hashes. Never start or stop containers.
            read_safe_host()
            import importlib.util
            module_path=Path(__file__).with_name("production-aws-compose-review.py")
            spec=importlib.util.spec_from_file_location("aws_compose_readonly_guard",module_path)
            if spec is None or spec.loader is None:
                raise GuardError("required AWS review guard module missing")
            reviewer=importlib.util.module_from_spec(spec)
            spec.loader.exec_module(reviewer)
            live, _config, containers=reviewer.inspect_live()
            reviewer.check_contract(live,source)
            for name, image in (("mongodb",MONGO_OCI),("redis",REDIS_OCI)):
                digest=image.split("@",1)[1]
                container=containers[name]
                if container["Image"] != digest:
                    raise GuardError(name+" Docker image ID differs from verified OCI index")
            if args.aws_production_admission:
                # The repository's current default Compose differs from live.
                # The production DB image refs and init mount must be
                # independently migrated/certified before a prod activation.
                raise GuardError("data-plane migration/change not certified; Docker Compose may recreate MongoDB/Redis")
            print("PASS: AWS source Mongo init hash, live Docker identities, eight volumes and blueprint contract")
            print("REVIEW ONLY: changing image references/mounts may recreate DB; production admission BLOCKED")
        return 0
    except (GuardError,OSError,ValueError,KeyError,TypeError,AssertionError,AttributeError,subprocess.SubprocessError) as exc:
        print("BLOCKED: immutable Compose plan guard: "+str(exc),file=sys.stderr)
        return 2


if __name__=="__main__":
    sys.exit(main())
