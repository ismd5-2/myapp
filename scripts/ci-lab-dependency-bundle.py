#!/usr/bin/env python3
"""Materialize reviewed minimal LDR inputs and rehearse their exact APT closure offline."""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile


def sibling(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


closure = sibling("ci-lab-closure")
upstream = sibling("ci-lab-upstream")
archives = sibling("ci-lab-archive-fetch")
native_tool = sibling("ci-lab-native-fixture")
ui_tool = sibling("ci-lab-ui-inputs")
docker_tool = sibling("ci-lab-guest-docker")
check = closure.check
REPO = closure.REPO
SHA = re.compile(r"[a-f0-9]{64}")
PKG = ("file", "package", "version", "arch", "sha256", "bytes")
PIN = ("id", "version", "sha256", "source")
NATIVE = {"mongod": "mongodb-org-server", "mongosh": "mongodb-mongosh",
          "redis-server": "redis-server", "redis-cli": "redis-tools"}
BUDGET = 3 * 1024**3


@contextmanager
def regular(path, maximum):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        props = os.fstat(stream.fileno())
        check(stat.S_ISREG(props.st_mode) and props.st_nlink == 1 and props.st_uid == os.geteuid()
              and not props.st_mode & 0o022 and 0 < props.st_size <= maximum, "ldr_bundle_file")
        yield stream, props.st_size


def read_pinned(path, digest):
    check(isinstance(digest, str) and SHA.fullmatch(digest), "ldr_bundle_review_pin")
    with regular(path, 1024**2) as (stream, size):
        raw = stream.read(size + 1)
    check(len(raw) == size and hashlib.sha256(raw).hexdigest() == digest, "ldr_bundle_receipt_digest")
    return json.loads(raw)


def copy_verified(source, target, size, digest):
    with regular(source, size) as (src, actual), target.open("xb") as dst:
        check(actual == size, "ldr_bundle_size")
        remaining = size
        data_hash = hashlib.sha256()
        while remaining:
            block = src.read(min(remaining, 1024**2))
            check(block, "ldr_bundle_size")
            remaining -= len(block)
            data_hash.update(block)
            dst.write(block)
        check(not src.read(1) and data_hash.hexdigest() == digest, "ldr_bundle_digest")
        dst.flush()
        os.fsync(dst.fileno())


def payload(value):
    return (json.dumps(value, sort_keys=True, indent=2) + "\n").encode()


def write_json(path, value):
    with path.open("xb") as stream:
        stream.write(payload(value))
        stream.flush()
        os.fsync(stream.fileno())


def profile_names(profiles, name, limit):
    raw = profiles[name]["packages"]
    check(isinstance(raw, list) and 0 < len(raw) <= limit
          and all(isinstance(package, str) and re.fullmatch(r"[a-z0-9][a-z0-9+.-]+", package) for package in raw)
          and len(set(raw)) == len(raw), "ldr_bundle_profile")
    return set(raw)


def select(review, expected, observed, archive_root, upstream_roots, native_path):
    check(set(review) == {"schema", "repositoryId", "sourceSha", "role", "baseImageSha256", "statusSha256",
                          "observedSha256", "archiveReceiptSha256", "upstreamReceiptSha256", "nativeSha256"}
          and review["schema"] == 1 and review["repositoryId"] == REPO
          and re.fullmatch(r"[a-f0-9]{40}", expected) and review["sourceSha"] == expected
          and review["role"] in ("ui", "full-ci"), "ldr_bundle_review")
    observation = read_pinned(observed, review["observedSha256"])
    base = observation["baseStatusReceipt"]
    check(observation["repositoryId"] == REPO and base["repositoryId"] == REPO
          and base["status"] == "offline-signed-image-boot-status-exported"
          and base["imageSha256"] == review["baseImageSha256"] and base["statusSha256"] == review["statusSha256"],
          "ldr_bundle_snapshot_identity")
    role = review["role"]
    raw_rows = observation["packages"]
    pins = {r["package"]: r for r in raw_rows}
    check(len(pins) == len(raw_rows) == len({r["file"] for r in raw_rows}) and len(pins) <= 200,
          "ldr_bundle_duplicate")
    profiles = observation["profiles"]
    ui_names = profile_names(profiles, "ui", 150)
    native_names = set(NATIVE.values())
    check(not ui_names & (docker_tool.REQUIRED | native_names), "ldr_bundle_profile")
    expected_names = profile_names(profiles, role, 200) if role == "full-ci" else ui_names.copy()
    docker_names = expected_names - ui_names
    if role == "full-ci":
        check(ui_names <= expected_names and docker_tool.REQUIRED <= docker_names
              and not native_names & docker_names and len(docker_names) <= 120, "ldr_bundle_profile")
    native_manifest = None
    if review["nativeSha256"] is not None:
        check(role == "ui" and native_path is not None
              and profile_names(profiles, "ui-native-package-deps", 200) == ui_names | native_names,
              "ldr_bundle_native_role")
        observed_native = read_pinned(native_path, review["nativeSha256"])
        native_manifest = {"schema": 1, "repositoryId": observed_native["repositoryId"],
                           "sourceSha": expected, "binaries": observed_native["binaries"]}
        native_tool.validate(native_manifest, expected)
        for binary in native_manifest["binaries"]:
            row = pins[NATIVE[binary["name"]]]
            check(binary["version"] == row["version"] and binary["source"] == row["source"],
                  "ldr_bundle_native_pin")
        expected_names |= native_names
    check(native_manifest is not None or native_path is None, "ldr_bundle_native_role")
    archive_root = closure.private(archive_root)
    tool_receipt = read_pinned(archive_root / "receipt.json", review["archiveReceiptSha256"])
    tool_pins = [{k: a[k] for k in PIN} for a in tool_receipt["artifacts"]]
    lock = {"schema": 1, "repositoryId": REPO, "sourceSha": expected, "inputs": tool_pins}
    archives.rows(lock, expected)
    check(tool_receipt["repositoryId"] == REPO and tool_receipt["status"] == "archive-pins-verified-not-approved-lock"
          and tool_receipt["artifacts"] == observation["toolchainReceipt"]["artifacts"]
          and {p.name for p in archive_root.iterdir()} == {"receipt.json", *(a["file"] for a in tool_receipt["artifacts"])},
          "ldr_bundle_archive_receipt")
    browser, = [a for a in tool_receipt["artifacts"] if a["id"] == "browser"]
    selected = {}
    receipt_pins = review["upstreamReceiptSha256"]
    check(isinstance(receipt_pins, list) and 0 < len(receipt_pins) == len(set(receipt_pins)) == len(upstream_roots) <= 8,
          "ldr_bundle_upstream_receipt")
    for directory, digest in zip(upstream_roots, receipt_pins):
        root = closure.private(directory)
        receipt = read_pinned(root / "receipt.json", digest)
        check(receipt["repositoryId"] == REPO and receipt["status"] == "upstream-pins-verified-not-closure",
              "ldr_bundle_upstream_receipt")
        for repo, rows in receipt["repositories"].items():
            check(repo in upstream.REPOS and isinstance(rows, list) and 0 < len(rows) <= 30,
                  "ldr_bundle_upstream_receipt")
            debs = closure.private(root / repo / "debs")
            matching = [r for r in rows if r["package"] in expected_names]
            if matching:
                check({p.name for p in debs.iterdir()} == {r["file"] for r in rows}, "ldr_bundle_upstream_extra")
            for row in matching:
                name = row["package"]
                if name in ui_names or (name in docker_names and name not in docker_tool.REQUIRED):
                    check(repo.startswith("ubuntu-"), "ldr_bundle_package_origin")
                elif name in docker_tool.REQUIRED:
                    check(repo == "docker", "ldr_bundle_package_origin")
                else:
                    check(repo == ("mongo" if name.startswith("mongodb-") else "redis"), "ldr_bundle_package_origin")
                # Observations may use an epoch-encoded local name. The signed
                # index supplies the basename used for assembly and verification.
                check(name not in selected and all(row[k] == pins[name][k] for k in (*PKG[1:], "source"))
                      and re.fullmatch(r"[A-Za-z0-9_+.~%:-]+\.deb", row["file"])
                      and row["source"].startswith(upstream.REPOS[repo][0])
                      and row["file"] == row["source"].rsplit("/", 1)[-1]
                      and type(row["bytes"]) is int and 0 < row["bytes"] <= 512 * 1024**2,
                      "ldr_bundle_upstream_pin")
                selected[name] = (row, debs / row["file"])
    check(selected.keys() == expected_names and sum(r["bytes"] for r, _ in selected.values()) <= BUDGET,
          "ldr_bundle_upstream_missing")
    return base, lock, archive_root, browser, selected, ui_names, docker_names, native_manifest


def extract_binary(deb, row, target):
    # Decode data only with bounded output. Select exactly one regular executable.
    with tempfile.TemporaryFile() as raw:
        subprocess.run(["prlimit", "--fsize=1073741824", "--", "dpkg-deb", "--fsys-tarfile", str(deb)],
                       stdout=raw, stderr=subprocess.DEVNULL, timeout=120, check=True)
        raw.seek(0)
        with tarfile.open(fileobj=raw, mode="r:") as archive:
            members = archive.getmembers()
            check(len(members) <= 20000, "ldr_bundle_native_archive")
            name = "usr/bin/" + row["name"]
            matches = [m for m in members if m.name in (name, "./" + name)]
            check(len(matches) == 1 and matches[0].isreg() and matches[0].mode & 0o111
                  and 0 < matches[0].size <= 256 * 1024**2, "ldr_bundle_native_file")
            with archive.extractfile(matches[0]) as src, target.open("xb") as dst:
                shutil.copyfileobj(src, dst)
            target.chmod(0o700)
            check(closure.sha(target) == row["sha256"], "ldr_bundle_native_digest")


def manifest_hashes(root):
    records = {}
    for dirpath, dirs, files in os.walk(root):
        for name in dirs:
            directory = closure.private(Path(dirpath) / name)
            records[directory.relative_to(root).as_posix() + "/"] = "directory"
        for name in files:
            path = Path(dirpath) / name
            rel = path.relative_to(root).as_posix()
            if rel == "receipt.json":
                continue
            with regular(path, 512 * 1024**2) as (stream, _):
                records[rel] = hashlib.file_digest(stream, "sha256").hexdigest()
        check(len(records) <= 260, "ldr_bundle_file_count")
    return records


def verify(root, receipt_sha, expected, role, image):
    root = closure.private(root)
    receipt = read_pinned(root / "receipt.json", receipt_sha)
    check(receipt["schema"] == 1 and receipt["repositoryId"] == REPO and receipt["sourceSha"] == expected
          and receipt["role"] == role and receipt["baseImageSha256"] == image
          and receipt["status"] == "dependency-bundle-solver-rehearsed"
          and receipt["readinessAuthorized"] is False and receipt["files"] == manifest_hashes(root),
          "ldr_bundle_invalid")
    return receipt


def materialize(review, review_sha, expected, inputs, output, apply=False, existing_receipt=None):
    base, lock, archive_root, browser, selected, ui_names, docker_names, native = select(review, expected, *inputs[:-1])
    status = Path(inputs[-1]).absolute()
    with regular(status, 4 * 1024**2) as (stream, size):
        check(size == base["statusBytes"] and hashlib.file_digest(stream, "sha256").hexdigest() == base["statusSha256"],
              "ldr_bundle_snapshot_digest")
    root = closure.private(output)
    plan = {"schema": 1, "repositoryId": REPO, "sourceSha": expected, "role": review["role"],
            "baseImageSha256": base["imageSha256"], "statusSha256": base["statusSha256"], "reviewSha256": review_sha,
            "packages": len(selected), "nativeBinaries": native is not None, "readinessAuthorized": False}
    if not apply:
        return {**plan, "status": "dependency-bundle-plan"}
    check(shutil.disk_usage(root).free >= 2 * BUDGET, "ldr_bundle_capacity")
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        final = root / "verified"
        if os.path.lexists(final):
            check({p.name for p in root.iterdir()} == {"verified"}, "ldr_bundle_workspace")
            receipt = verify(final, existing_receipt, expected, plan["role"], plan["baseImageSha256"])
            check(all(receipt[k] == value for k, value in plan.items()), "ldr_bundle_existing_review")
            return {**plan, "status": "dependency-bundle-already-verified", "receiptSha256": existing_receipt}
        check(not any(root.iterdir()) and existing_receipt is None, "ldr_bundle_workspace")
        for artifact in archives.rows(lock, expected):
            with regular(archive_root / artifact["file"], archives.MAX) as (stream, _):
                check(hashlib.file_digest(stream, "sha256").hexdigest() == artifact["sha256"], "ldr_bundle_archive_digest")
        with tempfile.TemporaryDirectory(prefix=".bundle-", dir=root) as temporary:
            stage = Path(temporary)
            out = stage / "output"
            out.mkdir(mode=0o700)
            debs = stage / "debs"
            debs.mkdir(mode=0o700)
            status_copy = stage / "status"
            copy_verified(status, status_copy, base["statusBytes"], base["statusSha256"])
            rows = []
            for name in sorted(selected):
                row, path = selected[name]
                copy_verified(path, debs / row["file"], row["bytes"], row["sha256"])
                rows.append({k: row[k] for k in PKG})
            apt_lock = {k: plan[k] for k in ("schema", "repositoryId", "sourceSha", "baseImageSha256", "statusSha256")}
            apt_lock["packages"] = rows
            work = stage / "solver"
            work.mkdir(mode=0o700)
            result = closure.run(apt_lock, expected, debs, status_copy, work, only_new=True)
            check(result["status"] == "solver-closure-pass-on-supplied-snapshot" and result["installCount"] == len(rows),
                  "ldr_bundle_closure")
            ui = out / "ui"
            ui.mkdir(mode=0o700)
            (ui / "debs").mkdir(mode=0o700)
            copy_verified(archive_root / "chrome.zip", ui / "chrome.zip", browser["bytes"], browser["sha256"])
            ui_manifest = {"schema": 1, "repositoryId": REPO, "browserVersion": browser["version"], "browserSha256": browser["sha256"],
                           "packages": [r for r in rows if r["package"] in ui_names]}
            for row in ui_manifest["packages"]:
                shutil.move(debs / row["file"], ui / "debs" / row["file"])
            ui_tool.validate_bundle(ui, ui_manifest)
            write_json(ui / "manifest.json", ui_manifest)
            if docker_names:
                docker = out / "docker"
                docker.mkdir(mode=0o700)
                docker_rows = [selected[name][0] for name in sorted(docker_names)]
                for row in docker_rows:
                    shutil.move(debs / row["file"], docker / row["file"])
                manifest = {"schema": 1, "repositoryId": REPO, "sourceSha": expected, "packages": docker_rows}
                docker_tool.validate(docker, manifest, expected)
                write_json(out / "docker-manifest.json", manifest)
            if native is not None:
                fixture = out / "fixture"
                fixture.mkdir(mode=0o700)
                (fixture / "bin").mkdir(mode=0o700)
                for row in native["binaries"]:
                    package = selected[NATIVE[row["name"]]][0]
                    extract_binary(debs / package["file"], row, fixture / "bin" / row["name"])
                native_tool.verified_binaries(fixture / "bin", native, expected)
                write_json(fixture / "manifest.json", native)
            write_json(out / "toolchain.json", lock)
            write_json(out / "closure.json", apt_lock)
            receipt = {**plan, "status": "dependency-bundle-solver-rehearsed", "solver": result,
                       "files": manifest_hashes(out)}
            write_json(out / "receipt.json", receipt)
            receipt_sha = closure.sha(out / "receipt.json")
            os.rename(out, final)
            os.fsync(fd)
            return {**receipt, "receiptSha256": receipt_sha}
    finally:
        os.close(fd)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("review", "review-sha256", "source-sha", "observed", "archives", "status", "output"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--upstream", action="append", required=True)
    parser.add_argument("--native")
    parser.add_argument("--existing-receipt-sha256")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    try:
        review = read_pinned(Path(args.review), args.review_sha256)
        result = materialize(review, args.review_sha256, args.source_sha,
                             (Path(args.observed), args.archives, args.upstream, Path(args.native) if args.native else None, args.status),
                             args.output, args.apply, args.existing_receipt_sha256)
        print(json.dumps({k: v for k, v in result.items() if k != "files"}))
        return 0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError, tarfile.TarError) as error:
        code = str(error) if re.fullmatch(r"ldr_[a-z_]+", str(error)) else "ldr_bundle_failed"
        print(json.dumps({"status": "blocked", "code": code, "readinessAuthorized": False}))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
