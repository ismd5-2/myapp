#!/usr/bin/env python3
"""Interactive first install using an already authenticated release.

The first administrator is created in the existing web /setup flow after HTTPS.
Existing project, Fleet, database and site ownership checks remain mandatory.
"""
from __future__ import annotations

import argparse
import ctypes
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
import zlib

import apply_engine
import os_dependencies
import os_provision
import workflow
from deploy_engine import fqdn
from runtime_probe import NoRedirect


class SessionError(Exception):
    pass


def run(argv: list[str], *, timeout=1200, cwd=None) -> bytes:
    try:
        result = subprocess.run(
            argv,
            capture_output=True,
            check=True,
            timeout=timeout,
            cwd=cwd,
            env={**os.environ, "DEBIAN_FRONTEND": "noninteractive"},
        )
        return result.stdout
    except (OSError, subprocess.SubprocessError) as exc:
        # Package/HTTP/Compose logs can contain credentials. Keep raw output out.
        raise SessionError("Command failed: " + Path(argv[0]).name) from exc


def get_https(url: str, limit: int) -> bytes:
    if not url.startswith("https://download.docker.com/linux/"):
        raise SessionError("Unexpected Docker repository URL")
    try:
        with urllib.request.build_opener(NoRedirect()).open(url, timeout=45) as response:
            if response.status != 200:
                raise SessionError("Docker repository returned non-200")
            data = response.read(limit + 1)
            if len(data) > limit:
                raise SessionError("Repository metadata exceeds size limit")
            return data
    except OSError as exc:
        raise SessionError("Cannot read official Docker repository over verified HTTPS") from exc


def version_key(value: str) -> tuple[int, ...]:
    match = re.fullmatch(
        r"([0-9]{1,2}):([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})-[A-Za-z0-9.+_~:-]{1,100}", value
    )
    if not match:
        raise SessionError("Unsupported stable Docker package version")
    return tuple(map(int, match.groups()))


def rpm_metadata(compressed: bytes, relative: str, *, limit=32 * 1024 * 1024) -> bytes:
    if relative.endswith(".gz"):
        try:
            with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
                result = stream.read(limit + 1)
        except (OSError, EOFError, zlib.error) as error:
            raise SessionError("Invalid gzip RPM metadata") from error
        if len(result) > limit:
            raise SessionError("Expanded RPM metadata too large")
        return result
    if not relative.endswith(".zst"):
        raise SessionError("Unsupported RPM metadata compression")
    # libzstd is supplied by the signed OS repositories on supported RPM hosts.
    # Resolve only trusted system paths; no downloaded Python/native codec or pip.
    library = None
    for parent in ("/usr/lib64", "/lib64", "/usr/lib/x86_64-linux-gnu", "/lib/x86_64-linux-gnu"):
        path = Path(parent) / "libzstd.so.1"
        if not path.exists():
            continue
        path = path.resolve()
        if (
            path.parent
            not in {
                Path(p).resolve()
                for p in ("/usr/lib64", "/lib64", "/usr/lib/x86_64-linux-gnu", "/lib/x86_64-linux-gnu")
            }
            or not path.is_file()
            or path.stat().st_uid != 0
            or path.stat().st_mode & 0o022
        ):
            raise SessionError("Untrusted system zstd library")
        try:
            library = ctypes.CDLL(str(path))
        except OSError as error:
            raise SessionError("Cannot load system zstd library") from error
        break
    if library is None:
        raise SessionError("Signed OS libzstd package is required for RPM metadata")
    library.ZSTD_decompress.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t]
    library.ZSTD_decompress.restype = ctypes.c_size_t
    library.ZSTD_isError.argtypes = [ctypes.c_size_t]
    library.ZSTD_isError.restype = ctypes.c_uint
    destination = ctypes.create_string_buffer(limit + 1)
    incoming = ctypes.create_string_buffer(compressed)
    size = library.ZSTD_decompress(destination, limit + 1, incoming, len(compressed))
    if library.ZSTD_isError(size) or size > limit:
        raise SessionError("Invalid or oversized zstd RPM metadata")
    return ctypes.string_at(destination, size)


def docker_package_catalog(report: dict) -> dict[str, list[str]]:
    versions = {"docker-ce": [], "docker-ce-cli": []}
    host = report["host"]
    if host["packageManager"] == "apt":
        url = (
            "https://download.docker.com/linux/"
            + host["dockerRepo"]
            + "/dists/"
            + host["codename"]
            + "/stable/binary-amd64/Packages.gz"
        )
        compressed = get_https(url, 4 * 1024 * 1024)
        with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as source:
            data = source.read(16 * 1024 * 1024 + 1)
        if len(data) > 16 * 1024 * 1024:
            raise SessionError("Expanded Docker metadata too large")
        for stanza in data.decode().split("\n\n"):
            fields = dict(
                line.split(": ", 1)
                for line in stanza.splitlines()
                if ": " in line and not line.startswith(" ")
            )
            if fields.get("Package") in versions and fields.get("Architecture") == "amd64":
                value = fields.get("Version", "")
                if os_provision.VERSION.fullmatch(value):
                    try:
                        version_key(value)
                        versions[fields["Package"]].append(value)
                    except SessionError:
                        pass
    else:
        base = "https://download.docker.com/linux/centos/9/x86_64/stable/"
        index = ET.fromstring(get_https(base + "repodata/repomd.xml", 1024 * 1024))
        ns = {"r": "http://linux.duke.edu/metadata/repo"}
        primary = index.find("r:data[@type='primary']", ns)
        location = primary.find("r:location", ns) if primary is not None else None
        relative = location.get("href", "") if location is not None else ""
        if not re.fullmatch(r"repodata/[a-zA-Z0-9._-]+\.xml\.(?:gz|zst)", relative):
            raise SessionError("Unsafe RPM metadata location")
        checksum = primary.find("r:checksum", ns)
        algorithm = checksum.get("type", "") if checksum is not None else ""
        expected = (checksum.text or "").strip() if checksum is not None else ""
        length = {"sha256": 64, "sha512": 128}.get(algorithm)
        if not length or not re.fullmatch("[a-f0-9]{" + str(length) + "}", expected):
            raise SessionError("RPM metadata requires an approved checksum")
        compressed = get_https(base + relative, 8 * 1024 * 1024)
        if hashlib.new(algorithm, compressed).hexdigest() != expected:
            raise SessionError("RPM metadata checksum mismatch")
        raw = rpm_metadata(compressed, relative)
        ns = {"p": "http://linux.duke.edu/metadata/common"}
        for package in ET.fromstring(raw).findall("p:package", ns):
            if (
                package.findtext("p:name", namespaces=ns) not in versions
                or package.findtext("p:arch", namespaces=ns) != "x86_64"
            ):
                continue
            v = package.find("p:version", ns)
            if v is None:
                continue
            value = v.get("epoch", "0") + ":" + v.get("ver", "") + "-" + v.get("rel", "")
            try:
                version_key(value)
                versions[package.findtext("p:name", namespaces=ns)].append(value)
            except SessionError:
                pass
    return versions


def docker_version(report: dict) -> str:
    versions = docker_package_catalog(report)["docker-ce"]
    if not versions:
        raise SessionError("No supported stable Docker CE version in official repository")
    return max(versions, key=version_key)


def docker_package_versions(report: dict) -> tuple[str, str]:
    catalog = docker_package_catalog(report)
    # RPM epochs belong to individual packages: CE uses 3, CLI uses 1.
    # Match the actual version-release, without borrowing the engine epoch.
    for engine in sorted(catalog["docker-ce"], key=version_key, reverse=True):
        clients = [
            value for value in catalog["docker-ce-cli"] if value.split(":", 1)[1] == engine.split(":", 1)[1]
        ]
        if clients:
            return engine, max(clients, key=version_key)
    raise SessionError("No matching stable Docker CE/CLI release in official repository")


def authorize_local_lab() -> None:
    _, _, marker, fixture = apply_engine.lab_paths()
    if fixture:
        raise SessionError("Public installer cannot authorize a test-fixture host")
    parent = marker.parent
    if parent.is_symlink() or (
        parent.exists() and (parent.stat().st_uid != 0 or parent.stat().st_mode & 0o022)
    ):
        raise SessionError("Unsafe local authorization directory")
    if not parent.exists():
        parent.mkdir(mode=0o700)
    if not marker.exists() and not marker.is_symlink():
        fd = os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w") as output:
            output.write(apply_engine.LAB_MARKER)
    apply_engine.check_lab_marker(marker, False)


def ensure_docker(domain: str) -> None:
    report = os_dependencies.build_report(domain)
    if report.get("status") != "pass":
        raise SessionError("Host preflight blocked Docker provisioning")
    action = report["docker"]["action"]
    if action == "reuse-existing":
        run(["docker", "info", "--format", "{{.ServerVersion}}"], timeout=30)
        run(["docker", "compose", "version"], timeout=30)
        return
    if action != "install-after-approval":
        raise SessionError("Existing Docker requires manual repair; it will not be replaced")
    # Preserve the existing conflict/data/repository guards before any package work.
    os_provision.reject_existing_state(None)
    manager = report["host"]["packageManager"]
    os_provision.installed_package_conflict(manager, False)
    if not shutil.which("gpg"):
        if manager == "apt":
            run(["apt-get", "update"])
            run(
                [
                    "apt-get",
                    "install",
                    "-y",
                    "--no-remove",
                    "--no-install-recommends",
                    "gnupg",
                    "ca-certificates",
                ]
            )
        else:
            run(["dnf", "install", "-y", "gnupg2", "ca-certificates"])
    with tempfile.TemporaryDirectory(prefix="ismd5-docker-key-") as temp:
        key = Path(temp) / "docker.asc"
        key.write_bytes(
            get_https("https://download.docker.com/linux/" + report["host"]["dockerRepo"] + "/gpg", 65536)
        )
        key.chmod(0o600)
        raw = run(
            ["gpg", "--batch", "--no-default-keyring", "--with-colons", "--show-keys", str(key)], timeout=20
        )
        expected = os_provision.DEB_FPR if manager == "apt" else os_provision.RPM_FPR
        if os_provision.primary_fingerprint(raw.decode()) != expected:
            raise SessionError("Docker repository signing-key fingerprint mismatch")
        # The independent trust anchor is the primary GPG fingerprint in the
        # authenticated installer. Hash the authenticated bytes for the old API.
        digest = hashlib.sha256(key.read_bytes()).hexdigest()
        version, cli_version = docker_package_versions(report)
        plan = os_provision.profile_plan(report, version, digest, cli_version)
        os_provision.apply(
            argparse.Namespace(
                experimental_lab=True,
                engine_version=version,
                cli_version=cli_version,
                key_sha256=digest,
                trusted_key=key,
                approve_plan=plan["approvalDigest"],
                confirm="INSTALL-DOCKER-LAB:"
                + report["host"]["os"]
                + ":"
                + report["host"]["version"]
                + ":"
                + domain,
            ),
            plan,
        )
        # Fresh RPM installations do not enable Docker automatically. Keep the
        # new application's restart policy effective after a host reboot too.
        run(["systemctl", "enable", "--now", "docker"], timeout=60)


def pull_images(manifest, distribution_host, services=None):
    from distribution import image_locations, OFFLINE_REGISTRY, runtime_images, VPS_MIRRORS

    registry = manifest["registryImages"]
    original = runtime_images(registry, manifest.get("registryMirrors", {}))
    if distribution_host == OFFLINE_REGISTRY:
        sources = [image_locations(registry, OFFLINE_REGISTRY)]
    elif distribution_host == "auto":
        sources = [registry, *(image_locations(registry, host) for host in VPS_MIRRORS)]
    elif distribution_host in VPS_MIRRORS:
        sources = [image_locations(registry, distribution_host), registry]
    elif distribution_host == "install.quangit.pro":
        sources = [registry]
    else:
        raise SessionError("Unapproved image distribution source")
    result = {}
    for name in services or registry:
        choices = [source[name] for source in sources]
        if distribution_host == "auto":
            choices.append(original[name])
        for ref in dict.fromkeys(choices):
            try:
                apply_engine.docker(["pull", ref], timeout=900)
                result[name] = ref
                break
            except apply_engine.ImageUnavailable:
                continue
        else:
            raise SessionError(f"No registry supplies the verified {name} image")
    return result


def install(statement: dict, archive: Path, domain: str, *, confirm=input, distribution_host=None, offline=None) -> dict:
    if os.geteuid() != 0:
        raise SessionError("Run installation as root")
    if os.environ.get("ISMD5_INSTALLER_TESTING") or os.environ.get("ISMD5_INSTALLER_TEST_ROOT"):
        raise SessionError("Public installation refuses test-fixture environment variables")
    domain = fqdn(domain)
    options = argparse.Namespace(
        source="offline",
        domain=domain,
        commit=statement["commit"],
        bundle=archive,
        sha256=statement["zipSha256"],
        url=None,
        repo=None,
        prepare=False,
        workspace=None,
    )
    import pusher_host
    options.pusher_host = pusher_host.hostname(domain)
    preview = workflow.build_workflow(options)
    if options.pusher_host:
        print("Pusher · " + options.pusher_host + " (Soketi, Nginx, TLS, systemd)")
    import https_ingress

    if https_ingress.STATE.exists() or https_ingress.STATE.is_symlink():
        raise SessionError(
            "HTTPS resources already belong to an installation; recover its original project instead"
        )
    if offline is not None:
        offline.validate_tls(domain)
    phrase = "INSTALL-STANDALONE:" + domain + ":" + statement["commit"]
    if confirm("Bạn xác nhận cài đặt? [y/n]: ").strip().lower() != "y":
        raise SessionError("Installation cancelled before any host changes")
    authorize_local_lab()
    print("Chuẩn bị Docker và Compose...")
    if offline is None:
        ensure_docker(domain)
    else:
        offline.provision(domain)
    if distribution_host is not None:
        apply_engine.ensure_no_project_resources()
        from distribution import verify_bundle

        manifest = verify_bundle(archive)
        if offline is None:
            options.image_selection = pull_images(manifest, distribution_host)
        else:
            with offline.registry():
                options.image_selection = pull_images(manifest, distribution_host)
    with tempfile.TemporaryDirectory(prefix="ismd5-install-session-") as temp:
        options.prepare = True
        options.workspace = Path(temp) / "workspace"
        workflow.build_workflow(options)
        print("Tải image đã xác minh và khởi động ứng dụng...")
        result = apply_engine.apply(
            argparse.Namespace(
                domain=domain,
                commit=statement["commit"],
                stage=options.workspace / "release",
                prepared=options.workspace / "config",
                experimental_lab=True,
                confirm=phrase,
                image_selection=getattr(options, "image_selection", None),
                pusher_host=options.pusher_host,
            )
        )
    port = int(result["appBinding"].rsplit(":", 1)[1])
    # Use the application's existing /setup page after verified HTTPS is ready.
    print("Cấu hình HTTPS và kiểm tra ứng dụng...")
    if offline is None:
        ingress = https_ingress.install(domain, port, statement["commit"])
    else:
        ingress = https_ingress.install(domain, port, statement["commit"], local_tls=offline.tls)
    pusher = pusher_host.provision(apply_engine.PROJECT, options.pusher_host, offline is not None)
    return {
        **result,
        "pusher": pusher,
        "status": "ready-https",
        "phase": "standalone-install-session",
        "tls": "verified",
        "url": "https://" + domain,
        "firstAdministratorCreated": False,
        "setupUrl": "https://" + domain + "/setup",
        "setupRequired": True,
        "ingress": ingress,
        "productionCertified": False,
    }
