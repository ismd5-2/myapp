#!/usr/bin/env python3
"""Build and consume a publisher-signed Ubuntu 24.04 amd64 offline bundle."""
from __future__ import annotations

import argparse
import contextlib
import http.server
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import subprocess
import tempfile
import threading
import zipfile

import oci_mirror
import online_install
from distribution import OFFLINE_REGISTRY
from install_session import SessionError, run


DOCKER_PACKAGES = {"docker-ce", "docker-ce-cli", "containerd.io", "docker-compose-plugin"}
REQUIRED_PACKAGES = DOCKER_PACKAGES | {"nginx", "nginx-common"}


def inspect_images(directory, references):
    graphs = {}
    for service, ref in references.items():
        layout = directory / "oci" / service
        graph = oci_mirror.inspect_layout(layout, ref.rsplit("@", 1)[1])
        found = {item.name for item in (layout / "blobs/sha256").iterdir()}
        if found != {digest.split(":")[1] for digest in graph["blobs"]}:
            raise SessionError("Offline OCI directory contains unreferenced content")
        graphs[service] = graph
    return graphs


def available_packages(paths):
    packages = {}
    for path in paths:
        if path.is_symlink() or not path.is_file():
            raise SessionError("Offline packages must be regular Debian archives")
        package = run(["dpkg-deb", "-f", str(path), "Package"], timeout=20).decode().strip()
        architecture = run(["dpkg-deb", "-f", str(path), "Architecture"], timeout=20).decode().strip()
        if not re.fullmatch(r"[a-z0-9][a-z0-9+.-]+", package) or architecture not in {"amd64", "all"}:
            raise SessionError("Invalid Debian package identity or architecture")
        if package in packages:
            raise SessionError("Multiple versions of an offline Debian package")
        packages[package] = path
    if not REQUIRED_PACKAGES <= packages.keys():
        raise SessionError("Offline bundle requires Docker Engine, Compose and Nginx packages")
    return packages


@contextlib.contextmanager
def serve_registry(directory, graphs):
    assets = {}
    for name, graph in graphs.items():
        for digest, metadata in graph["blobs"].items():
            path = directory / "oci" / name / "blobs/sha256" / digest.split(":")[1]
            assets["blobs", digest] = (path, "application/octet-stream", metadata["size"])
            if digest in graph["manifests"]:
                assets["manifests", digest] = (path, graph["manifests"][digest], metadata["size"])

    class Reader(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.respond(True)

        def do_HEAD(self):
            self.respond(False)

        def log_message(self, *_):
            pass

        def respond(self, include_body):
            if self.path == "/v2/":
                self.send_response(200)
                self.send_header("Docker-Distribution-API-Version", "registry/2.0")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            match = re.fullmatch(r"/v2/quangit-standalone/(manifests|blobs)/(sha256:[0-9a-f]{64})", self.path)
            asset = assets.get(match.groups()) if match else None
            if asset is None:
                self.send_error(404)
                return
            path, media_type, size = asset
            with path.open("rb") as source:
                self.send_response(200)
                self.send_header("Docker-Distribution-API-Version", "registry/2.0")
                self.send_header("Content-Type", media_type)
                self.send_header("Content-Length", str(size))
                self.send_header("Docker-Content-Digest", match[2])
                self.end_headers()
                if include_body:
                    shutil.copyfileobj(source, self.wfile, 1024 * 1024)

    host, port = OFFLINE_REGISTRY.split(":")
    with http.server.ThreadingHTTPServer((host, int(port)), Reader) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield
        finally:
            server.shutdown()
            thread.join()


class OfflineInstall:
    def __init__(self, directory, manifest, args):
        self.directory = directory
        self.graphs = inspect_images(directory, manifest["registryImages"])
        self.previous_commit = online_install.load_json(directory / "offline-manifest.json").get("previousCommit")
        self.packages = available_packages(sorted((directory / "packages").glob("*.deb")))
        self.tls = None
        if args.tls_certificate and args.tls_key:
            self.tls = self.read_tls(args)

    def read_tls(self, args):
        files = {}
        for name, path in (("certificate", args.tls_certificate), ("key", args.tls_key), ("ca", args.tls_ca)):
            if path is None:
                continue
            if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 1024 * 1024:
                raise SessionError("TLS requires regular PEM files")
            target = self.directory / (name + ".pem")
            target.write_bytes(path.read_bytes())
            target.chmod(0o600)
            files[name] = target
        context = ssl.create_default_context(cafile=str(files["ca"]) if "ca" in files else None)
        context.load_cert_chain(str(files["certificate"]), str(files["key"]), password="")
        return files

    def validate_tls(self, domain):
        if self.tls is None:
            raise SessionError("Offline HTTPS requires a certificate and private key")
        certificate = str(self.tls["certificate"])
        ca = ["-CAfile", str(self.tls["ca"])] if "ca" in self.tls else []
        run(["openssl", "verify", "-purpose", "sslserver", "-verify_hostname", domain,
             *ca, "-untrusted", certificate, certificate], timeout=20)

    def provision(self, domain):
        import os_dependencies
        import os_provision

        report = os_dependencies.build_report(domain)
        host = report.get("host", {})
        if (
            report.get("status") != "pass"
            or (host.get("os"), host.get("version"), host.get("arch")) != ("ubuntu", "24.04", "x86_64")
            or report["nginx"]["action"] == "reuse-existing-aapanel-nginx"
            or str(host.get("selinux")).lower() == "enforcing"
        ):
            raise SessionError("Offline install requires a supported Ubuntu 24.04 x86_64 host with system Nginx")
        action = report["docker"]["action"]
        if action not in {"reuse-existing", "install-after-approval"}:
            raise SessionError("Existing Docker requires operator repair")
        if action == "install-after-approval":
            os_provision.reject_existing_state(None)
            os_provision.installed_package_conflict("apt", False)
        requested = set(self.packages)
        if action == "reuse-existing":
            requested -= DOCKER_PACKAGES
        if Path("/usr/sbin/nginx").is_file() and action == "reuse-existing":
            requested.clear()
        if requested:
            installed = subprocess.run(
                ["dpkg-query", "-W", "-f=${db:Status-Abbrev} ${binary:Package}\\n", *sorted(requested)],
                capture_output=True, text=True, timeout=30, check=False,
            ).stdout
            present = {line[4:].split(":")[0] for line in installed.splitlines() if line.startswith("ii ")}
            local = [str(self.packages[name]) for name in sorted(requested - present)]
            if local:
                run(["apt-get", "--no-download", "--no-remove", "--no-install-recommends",
                     "install", "-y", *local])
        for service in ("docker", "nginx"):
            run(["systemctl", "enable", "--now", service], timeout=60)
        run(["docker", "compose", "version"], timeout=30)

    def verify_ancestry(self, current, target):
        if current != self.previous_commit or current == target:
            raise SessionError("This offline bundle was not signed as an update from the installed commit")

    def registry(self):
        return serve_registry(self.directory, self.graphs)


def approved_ancestor(args, commit, repo):
    previous = args.previous_commit
    if previous is None:
        return {}
    if not args.source or not online_install.COMMIT.fullmatch(previous) or previous == commit:
        raise SessionError("Offline updates require the preceding full commit and canonical source checkout")
    git = ["git", "-C", str(args.source), "--no-replace-objects"]
    origin = run([*git, "remote", "get-url", "origin"], timeout=30).decode().strip()
    if origin not in {f"https://github.com/{repo}", f"https://github.com/{repo}.git", f"git@github.com:{repo}.git"}:
        raise SessionError("Offline update source is not the approved release repository")
    if run([*git, "rev-parse", "HEAD"], timeout=30).decode().strip() != commit:
        raise SessionError("The offline update checkout must match the signed target commit")
    run([*git, "merge-base", "--is-ancestor", previous, commit], timeout=40)
    return {"previousCommit": previous}


def split_bundle(archive, destination, publisher_key, public_key):
    import hashlib
    from release_publisher import publish_dir

    def create(folder):
        manifest = {"schemaVersion": 1, "bytes": archive.stat().st_size, "sha256": online_install.sha(archive), "parts": []}
        with archive.open("rb") as source:
            number = 0
            while block := source.read(1024 * 1024):
                number += 1
                name = f"part-{number:03d}"
                digest = hashlib.sha256()
                size = 0
                with (folder / name).open("xb") as output:
                    for _ in range(1900):
                        if not block:
                            break
                        output.write(block)
                        digest.update(block)
                        size += len(block)
                        if size < 1900 * 1024**2:
                            block = source.read(1024 * 1024)
                manifest["parts"].append({"name": name, "bytes": size, "sha256": digest.hexdigest()})
        document = folder / "split-manifest.json"
        document.write_text(json.dumps(manifest, sort_keys=True) + "\n")
        shutil.copyfile(public_key, folder / public_key.name)
        (folder / "split.sig").write_bytes(online_install.openssl(
            "pkeyutl", "-sign", "-inkey", str(publisher_key), "-rawin", "-in", str(document)
        ))
        online_install.verify_publisher_signature(folder, document.name, "split.sig")

    publish_dir(destination, create)


def build(args):
    release = args.release.resolve()
    output = args.output.absolute()
    parts_dir = args.parts_dir.absolute() if args.parts_dir is not None else None
    if output.exists() or output.is_symlink() or parts_dir == output:
        raise SessionError("Use a new path for the offline bundle")
    key = args.publisher_key
    if (not key.is_absolute() or key.resolve() != key or not key.is_file()
            or key.stat().st_uid != os.geteuid() or key.stat().st_mode & 0o077):
        raise SessionError("Offline bundle requires the owned, private publisher key")
    if online_install.sha(args.trusted_root) != online_install.OFFLINE_TRUST_ROOT_SHA256:
        raise SessionError("Offline packaging requires the pinned public Sigstore root")
    commit = online_install.load_json(release / "statement.json")["commit"]
    if not online_install.COMMIT.fullmatch(commit):
        raise SessionError("Offline packaging requires the exact signed release commit")
    with tempfile.TemporaryDirectory(prefix=".standalone-offline-", dir=output.parent) as temp:
        work = Path(temp)
        for name in online_install.RELEASE_FILES:
            shutil.copyfile(release / name, work / name)
        verifier = online_install.cosign_verifier(work)
        shutil.copyfile(args.trusted_root, work / "trusted-root.json")
        statement, _ = online_install.verified_release(work, commit, offline=True)
        ancestry = approved_ancestor(args, commit, statement["repository"])
        signed_code = work / "verified-code/payload/standalone-installer"
        if not (signed_code / "offline_bundle.py").is_file():
            raise SessionError("The signed release must include offline installation support")
        files = {name: work / name for name in (*online_install.RELEASE_FILES, "trusted-root.json")}
        files.update({"install.sh": signed_code / "bootstrap.sh", "client.py": signed_code / "online_install.py"})
        client_pin = re.search(r"(?m)^client_sha256='([0-9a-f]{64})'$", files["install.sh"].read_text())
        if not client_pin or client_pin[1] != online_install.sha(files["client.py"]):
            raise SessionError("The signed bootstrap and its companion client disagree")
        files["cosign-verifier"] = Path(verifier)
        for service, ref in statement["registryImages"].items():
            source = release / ("oci" if service == "app" else "oci-" + service)
            graph = oci_mirror.inspect_layout(source, ref.rsplit("@", 1)[1])
            for digest in graph["blobs"]:
                name = digest.split(":")[1]
                files[f"oci/{service}/blobs/sha256/{name}"] = source / "blobs/sha256" / name
        for path in available_packages(sorted(args.packages.glob("*.deb"))).values():
            files["packages/" + path.name] = path
        inventory = {}
        for name, path in sorted(files.items()):
            if not 0 < path.stat().st_size <= online_install.offline_member_limit(name):
                raise SessionError("An offline artifact exceeds its size limit")
            inventory[name] = online_install.sha(path)
        if len(files) + 2 > 2200 or sum(path.stat().st_size for path in files.values()) > 38 * 1024**3 - 2 * 1024**2:
            raise SessionError("Offline bundle exceeds the supported limits")
        document = work / "offline-manifest.json"
        document.write_text(json.dumps({"schemaVersion": 1, "commit": commit,
                                        "profile": "ubuntu-24.04-amd64", "files": inventory, **ancestry}, sort_keys=True) + "\n")
        signature = work / "offline.sig"
        signature.write_bytes(online_install.openssl(
            "pkeyutl", "-sign", "-inkey", str(key), "-rawin", "-in", str(document)
        ))
        online_install.verify_publisher_signature(work, document.name, signature.name)
        archive = work / "offline.zip"
        with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_STORED) as bundle:
            for name, path in sorted({**files, document.name: document, signature.name: signature}.items()):
                bundle.write(path, name)
        if parts_dir is not None:
            split_bundle(archive, parts_dir, key, work / "publisher-public.pem")
        os.link(archive, output)
    return {"status": "offline-bundle-built", "commit": commit, "size": output.stat().st_size,
            "sha256": online_install.sha(output)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("release", "packages", "trusted-root", "publisher-key", "output"):
        parser.add_argument("--" + option, type=Path, required=True)
    parser.add_argument("--source", type=Path)
    parser.add_argument("--previous-commit")
    parser.add_argument("--parts-dir", type=Path, help="also export signed GitHub-sized parts")
    try:
        print(json.dumps(build(parser.parse_args()), sort_keys=True))
    except (OSError, ValueError, SessionError, oci_mirror.MirrorError, online_install.InstallError) as error:
        raise SystemExit(str(error))
