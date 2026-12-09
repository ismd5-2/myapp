#!/usr/bin/env python3
"""Read-only GHCR export, graph verification and approved mirror staging.

No registry pushes, signing, Docker daemon changes or app deployment. Staging
never enables the installer channel; its caller must verify the sealed release.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import tarfile
import tempfile
import urllib.parse
import urllib.request
import urllib.error
import sys
import fcntl
import secrets

from oci_release import IMAGE_NAME as IMAGE

REPOSITORY = IMAGE.removeprefix("ghcr.io/")
DIGEST = re.compile(r"sha256:[a-f0-9]{64}")
MANIFEST_TYPES = {
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.v2+json",
}
MAX_TOTAL = 12 * 1024**3


class MirrorError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def descriptor(value):
    if (
        not isinstance(value, dict)
        or not DIGEST.fullmatch(str(value.get("digest", "")))
        or type(value.get("size")) is not int
        or not 0 < value["size"] <= MAX_TOTAL
    ):
        raise MirrorError("Invalid OCI descriptor")
    return value["digest"], value["size"]


def sha_file(path):
    h = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def inspect_layout(root: Path, digest: str) -> dict:
    if not DIGEST.fullmatch(digest) or root.resolve() != root or root.is_symlink():
        raise MirrorError("Unsafe OCI root or digest")
    blobs = root / "blobs/sha256"
    if not blobs.is_dir() or any(p.is_symlink() for p in (root / "blobs", blobs)):
        raise MirrorError("OCI blob directory missing or unsafe")
    records, manifests = {}, {}
    total = 0

    def visit(subject, size=None, manifest=True):
        nonlocal total
        if subject in records:
            if size is not None and records[subject]["size"] != size:
                raise MirrorError("Conflicting OCI size")
            return
        if not DIGEST.fullmatch(subject) or len(records) >= 512:
            raise MirrorError("Invalid OCI graph")
        file = blobs / subject.split(":", 1)[1]
        if file.is_symlink() or not file.is_file() or not 0 < file.stat().st_size <= MAX_TOTAL:
            raise MirrorError("OCI blob missing or unsafe")
        actual = file.stat().st_size
        if (size is not None and actual != size) or sha_file(file) != subject.split(":", 1)[1]:
            raise MirrorError("OCI content digest or size mismatch")
        total += actual
        if total > MAX_TOTAL:
            raise MirrorError("OCI graph too large")
        records[subject] = {"size": actual}
        if manifest:
            if actual > 4 * 1024 * 1024:
                raise MirrorError("OCI manifest too large")
            data = json.loads(file.read_bytes())
            kind = data.get("mediaType")
            if kind not in MANIFEST_TYPES or data.get("schemaVersion") != 2:
                raise MirrorError("Unsupported OCI manifest")
            manifests[subject] = kind
            if "manifests" in data:
                for child in data["manifests"]:
                    child_digest, child_size = descriptor(child)
                    visit(child_digest, child_size, True)
            else:
                for child in [data.get("config"), *data.get("layers", [])]:
                    child_digest, child_size = descriptor(child)
                    visit(child_digest, child_size, False)

    visit(digest)
    return {
        "schemaVersion": 1,
        "rootDigest": digest,
        "blobs": records,
        "manifests": manifests,
        "totalBytes": total,
    }


class Registry:
    def __init__(self, actor=None, credential=None, *, image=None):
        self.repository = REPOSITORY
        service = self.host = "ghcr.io"
        token_url = "https://ghcr.io/token"
        headers = {}
        if image is not None:
            match = re.fullmatch(r"(?:docker.io/)?(library/(?:mongo|redis))@sha256:[a-f0-9]{64}", image)
            if not match:
                raise MirrorError("Only pinned official MongoDB and Redis images can use the public Docker registry")
            self.repository = match[1]
            self.host = "registry-1.docker.io"
            service = "registry.docker.io"
            token_url = "https://auth.docker.io/token"
        elif actor and credential:
            auth = base64.b64encode((actor + ":" + credential).encode()).decode()
            headers = {"Authorization": "Basic " + auth}
        elif actor or credential:
            raise MirrorError("Registry actor and credential must be configured together")
        query = urllib.parse.urlencode({"service": service, "scope": f"repository:{self.repository}:pull"})
        request = urllib.request.Request(token_url + "?" + query, headers=headers)
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as response:
            self.token = json.loads(response.read(65536)).get("token")
        if not self.token:
            raise MirrorError("Registry did not issue a scoped pull credential")

    def download(self, kind, digest, destination, expected=None):
        if kind not in ("manifests", "blobs") or not DIGEST.fullmatch(digest):
            raise MirrorError("Invalid registry read")
        url = f"https://{getattr(self, 'host', 'ghcr.io')}/v2/{getattr(self, 'repository', REPOSITORY)}/{kind}/{digest}"
        headers = {"Authorization": "Bearer " + self.token, "Accept": ", ".join(sorted(MANIFEST_TYPES))}
        opener = urllib.request.build_opener(NoRedirect())
        response = None
        # A GHCR blob may redirect to a signed CDN URL. Never forward the GHCR
        # Authorization header to another host or accept an HTTP downgrade.
        for attempt in range(5):
            try:
                response = opener.open(urllib.request.Request(url, headers=headers), timeout=90)
                break
            except urllib.error.HTTPError as error:
                if error.code not in (301, 302, 303, 307, 308):
                    raise
                url = urllib.parse.urljoin(url, error.headers.get("Location", ""))
                target = urllib.parse.urlsplit(url)
                if target.scheme != "https" or not target.hostname or target.username or target.password:
                    raise MirrorError("Unsafe registry redirect")
                headers = {}  # no credential forwarding, including same-host hops
        if response is None:
            raise MirrorError("Too many registry redirects")
        h, count = hashlib.sha256(), 0
        with response, destination.open("xb") as output:
            if response.status != 200:
                raise MirrorError("Registry did not return HTTP 200")
            destination.chmod(0o600)
            while chunk := response.read(1024 * 1024):
                count += len(chunk)
                if count > (4 * 1024 * 1024 if kind == "manifests" else MAX_TOTAL):
                    raise MirrorError("Registry content too large")
                h.update(chunk)
                output.write(chunk)
        if h.hexdigest() != digest.split(":", 1)[1] or (expected is not None and count != expected):
            raise MirrorError("Downloaded registry content differs from immutable digest")


def export(registry, digest: str, output: Path) -> dict:
    if not DIGEST.fullmatch(digest) or not output.is_absolute() or output.resolve() != output:
        raise MirrorError("Unsafe export digest or path")
    output.mkdir(mode=0o700)
    blobs = output / "blobs/sha256"
    blobs.mkdir(parents=True, mode=0o700)
    seen = set()
    total = 0

    def visit(subject, size=None, manifest=True):
        nonlocal total
        if subject in seen:
            return
        if len(seen) >= 512:
            raise MirrorError("OCI graph too large")
        seen.add(subject)
        file = blobs / subject.split(":", 1)[1]
        registry.download("manifests" if manifest else "blobs", subject, file, size)
        total += file.stat().st_size
        if total > MAX_TOTAL:
            raise MirrorError("OCI graph exceeds total limit")
        if manifest:
            data = json.loads(file.read_bytes())
            if data.get("mediaType") not in MANIFEST_TYPES:
                raise MirrorError("Unsupported registry manifest")
            if "manifests" in data:
                for child in data["manifests"]:
                    d, s = descriptor(child)
                    visit(d, s, True)
            else:
                for child in [data.get("config"), *data.get("layers", [])]:
                    d, s = descriptor(child)
                    visit(d, s, False)

    visit(digest)
    report = inspect_layout(output, digest)
    (output / "oci-layout").write_text('{"imageLayoutVersion":"1.0.0"}\n')
    (output / "index.json").write_text(
        json.dumps(
            {
                "schemaVersion": 2,
                "manifests": [
                    {
                        "mediaType": report["manifests"][digest],
                        "digest": digest,
                        "size": report["blobs"][digest]["size"],
                    }
                ],
            }
        )
    )
    return report


def write_archive(layout: Path, destination: Path) -> None:
    with tarfile.open(destination, "x:gz", compresslevel=1) as archive:
        for file in sorted(layout.rglob("*")):
            if file.is_file():
                archive.add(file, arcname=str(file.relative_to(layout)), recursive=False)


def stage_mirror(layout: Path, digest: str, commit: str, public_root: Path, *, service="app") -> dict:
    """Stage a previously approved image; does not enable the installer channel.

    The caller verifies the sealed release and both GitHub provenance bundles.
    Only registered, digest-verified content becomes reachable by the reader.
    """
    if (
        service not in {"app", "mongodb", "redis"}
        or not re.fullmatch(r"[a-f0-9]{40}", commit)
        or public_root.resolve() != public_root
        or public_root.is_symlink()
        or not public_root.is_dir()
    ):
        raise MirrorError("Unsafe publication namespace")
    if public_root.stat().st_mode & 0o022:
        raise MirrorError("Public root must not be group/world writable")
    graph = inspect_layout(layout, digest)
    release = public_root / "releases" / commit
    if not release.is_dir() or release.is_symlink() or (public_root / "releases").is_symlink():
        raise MirrorError("Previously verified release directory required")
    dirname = "oci" if service == "app" else "oci-" + service
    destination = release / dirname
    lock = os.open(public_root / ".registry-publish.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if destination.is_symlink():
            raise MirrorError("Registry release layout symlink rejected")
        if not destination.exists():
            with tempfile.TemporaryDirectory(prefix=".oci-stage-", dir=release) as work:
                stage = Path(work) / "oci"
                blobs = stage / "blobs/sha256"
                blobs.mkdir(parents=True, mode=0o755)
                for directory in (stage, stage / "blobs", blobs):
                    directory.chmod(0o755)
                for subject in graph["blobs"]:
                    name = subject.split(":", 1)[1]
                    with (layout / "blobs/sha256" / name).open("rb") as source, (blobs / name).open("xb") as output:
                        for chunk in iter(lambda: source.read(1024 * 1024), b""):
                            output.write(chunk)
                        os.fchmod(output.fileno(), 0o644)
                inspect_layout(stage, digest)
                stage.rename(destination)
        inspect_layout(destination, digest)
        target = public_root / "registry.json"
        if target.is_symlink():
            raise MirrorError("Registry inventory symlink rejected")
        current = (
            json.loads(target.read_bytes())
            if target.exists()
            else {"schemaVersion": 1, "blobs": {}, "manifests": {}}
        )
        if (
            current.get("schemaVersion") != 1
            or not isinstance(current.get("blobs"), dict)
            or not isinstance(current.get("manifests"), dict)
        ):
            raise MirrorError("Existing registry inventory cannot be adopted")
        for subject, item in graph["blobs"].items():
            previous = current["blobs"].get(subject)
            if previous and previous.get("size") != item["size"]:
                raise MirrorError("Existing immutable blob size changed")
            record = {"commit": commit, "size": item["size"]}
            if service != "app":
                record["layout"] = dirname
            current["blobs"].setdefault(subject, record)
        for subject, kind in graph["manifests"].items():
            if subject in current["manifests"] and current["manifests"][subject] != kind:
                raise MirrorError("Existing immutable manifest type changed")
            current["manifests"][subject] = kind
        temporary = public_root / (".registry-" + secrets.token_hex(8))
        with temporary.open("xb") as output:
            output.write(json.dumps(current, sort_keys=True).encode())
            os.fchmod(output.fileno(), 0o644)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, target)
    finally:
        os.close(lock)
    return {
        "rootDigest": digest,
        "commit": commit,
        "blobCount": len(graph["blobs"]),
        "installerChannelActivated": False,
    }


def main():
    parser = argparse.ArgumentParser(description="Read-only export of exact attested Application image")
    parser.add_argument("--image", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--archive", type=Path, help="Also write a new gzip archive of the verified OCI graph")
    args = parser.parse_args()
    os.umask(0o077)
    if not args.image.startswith(IMAGE + "@") or not DIGEST.fullmatch(args.image[len(IMAGE) + 1 :]):
        raise MirrorError("Only the approved immutable app repository may be exported")
    paths = [args.output] if args.archive is None else [args.output, args.archive]
    if any(not path.is_absolute() or path.resolve() != path or path.exists() for path in paths):
        raise MirrorError("Export paths must be new and absolute")
    registry = Registry(os.environ.get("GITHUB_ACTOR"), os.environ.get("GH_TOKEN"))
    report = export(registry, args.image.split("@", 1)[1], args.output)
    result = {"rootDigest": report["rootDigest"], "totalBytes": report["totalBytes"]}
    if args.archive is not None:
        write_archive(args.output, args.archive)
        result["archiveSha256"] = sha_file(args.archive)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never echo auth responses, signed CDN URLs or registry tokens.
        print("OCI_EXPORT_FAILED=" + type(error).__name__, file=sys.stderr)
        raise SystemExit(3)
