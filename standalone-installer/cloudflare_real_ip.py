"""Refresh Cloudflare trust for the Standalone installer's own HTTPS vhost."""
from __future__ import annotations

import errno
import fcntl
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import tempfile
import urllib.request

# This worker is copied to the host and cannot import the installer modules.
if os.path.lexists("/srv/quangit-standalone") and os.path.lexists("/srv/ismd5-standalone"):
    raise RuntimeError("Ambiguous Standalone roots")
NAMESPACE = "quangit" if os.path.lexists("/srv/quangit-standalone") else "ismd5"
SERVICE = NAMESPACE + "-standalone-cloudflare-real-ip"
INCLUDE = NAMESPACE + "-cloudflare-real-ip.inc"
EMPTY_CONFIG = b"# Managed by Application Standalone.\n"
API = "https://api.cloudflare.com/client/v4/ips"
MAX_FEED = 65536
SITES = {
    "/usr/sbin/nginx": Path(f"/etc/nginx/conf.d/{NAMESPACE}-standalone.conf"),
    "/www/server/nginx/sbin/nginx": Path(f"/www/server/panel/vhost/nginx/{NAMESPACE}-standalone.conf"),
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def unit_contents(worker: Path) -> dict[str, bytes]:
    return {
        "service": (
            "[Unit]\nDescription=Refresh Cloudflare client IPs for Standalone Nginx\n"
            "After=network-online.target\n"
            f"ConditionPathExists={worker.parent / 'receipt.json'}\n\n"
            "[Service]\nType=oneshot\nTimeoutStartSec=120\n"
            f"ExecStart=/usr/bin/python3 -I -B {worker}\n"
        ).encode(),
        "timer": (
            "[Unit]\nDescription=Refresh Standalone Cloudflare client IPs every six hours\n\n"
            "[Timer]\nOnActiveSec=1min\nOnCalendar=*-*-* 00/6:00:00\nPersistent=true\n\n"
            "[Install]\nWantedBy=timers.target\n"
        ).encode(),
    }


def file_bytes(path: Path, *, mode_mask=0o022) -> bytes:
    if path.resolve() != path:
        raise ValueError("Unexpected symlink in Cloudflare refresh path")
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as source:
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & mode_mask:
            raise ValueError("Unsafe file in Cloudflare refresh")
        return source.read()


def create_owned(path: Path, data: bytes, write_new, *, retry: bool, mode=0o600) -> None:
    try:
        write_new(path, data, mode)
    except FileExistsError:
        if not retry or file_bytes(path, mode_mask=0o077 if mode == 0o600 else 0o022) != data:
            raise ValueError("Existing Cloudflare refresh file differs from the installer copy")


def parse_feed(raw: bytes) -> list:
    document = json.loads(raw)
    if not isinstance(document, dict) or document.get("success") is not True:
        raise ValueError("Cloudflare IP list request did not succeed")
    result = document.get("result")
    if not isinstance(result, dict):
        raise ValueError("Invalid Cloudflare IP list")
    networks = set()
    for key, family, min_prefix in (("ipv4_cidrs", 4, 8), ("ipv6_cidrs", 6, 16)):
        entries = result.get(key)
        if not isinstance(entries, list) or not 1 <= len(entries) <= 512:
            raise ValueError("Invalid Cloudflare IP list length")
        for entry in entries:
            if not isinstance(entry, str) or "/" not in entry:
                raise ValueError("Invalid Cloudflare network")
            network = ipaddress.ip_network(entry)
            if (
                network.version != family or network.prefixlen < min_prefix
                or not network.is_global or network.is_multicast
            ):
                raise ValueError("Unsafe Cloudflare network")
            networks.add(network)
    return sorted(networks, key=lambda network: (network.version, network.network_address, network.prefixlen))


def fetch_networks() -> list:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    with opener.open(API, timeout=10) as response:
        data = response.read(MAX_FEED + 1)
    if len(data) > MAX_FEED:
        raise ValueError("Cloudflare IP list exceeds the size limit")
    return parse_feed(data)


def config_for(domain: str, networks: list) -> bytes:
    addresses = {
        ipaddress.ip_address(address[0])
        for *_, address in socket.getaddrinfo(domain, 443, type=socket.SOCK_STREAM)
    }
    if not addresses:
        raise ValueError("Standalone domain did not resolve to an IP address")
    if not all(any(address in network for network in networks) for address in addresses):
        return EMPTY_CONFIG
    return (
        EMPTY_CONFIG
        + b"real_ip_header CF-Connecting-IP;\nreal_ip_recursive off;\n"
        + "".join(f"set_real_ip_from {network};\n" for network in networks).encode("ascii")
    )


def replace_file(path: Path, data: bytes, mode: int, *, preserve_label=False) -> None:
    label = None
    if preserve_label:
        try:
            label = os.getxattr(path, "security.selinux", follow_symlinks=False)
        except OSError as exc:
            if exc.errno not in (errno.ENODATA, errno.ENOTSUP):
                raise
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
        next_path = Path(output.name)
        try:
            output.write(data)
            output.flush()
            os.fchmod(output.fileno(), mode)
            if label is not None:
                os.setxattr(next_path, "security.selinux", label)
            os.fsync(output.fileno())
            next_path.replace(path)
        finally:
            next_path.unlink(missing_ok=True)


def nginx(binary: str, *args: str) -> None:
    subprocess.run([binary, *args], check=True, timeout=15)


def refresh(state: Path) -> str:
    private = state / "private"
    for directory, mask in ((state, 0o022), (state / "acme", 0o022), (private, 0o077)):
        info = directory.lstat()
        if (
            directory.resolve() != directory or not stat.S_ISDIR(info.st_mode)
            or info.st_uid != os.geteuid() or info.st_mode & mask
        ):
            raise ValueError("Unsafe Cloudflare refresh directory")
    receipt = json.loads(file_bytes(private / "receipt.json", mode_mask=0o077))
    owner = json.loads(file_bytes(private / "owner.json", mode_mask=0o077))
    policy = receipt.get("cloudflareRealIp")
    if receipt.get("status") != "ready-https" or not isinstance(policy, dict):
        raise ValueError("Cloudflare refresh requires an enrolled HTTPS installation")
    binary = policy.get("binary")
    site = SITES.get(binary)
    claim = {"domain": receipt.get("domain"), "commit": receipt.get("commit"), "site": str(site)}
    if site is None or owner != claim or hashlib.sha256(file_bytes(site)).hexdigest() != policy.get("siteSha256"):
        raise ValueError("Standalone HTTPS ownership changed before Cloudflare refresh")

    include = state / "acme" / INCLUDE
    previous = file_bytes(include)
    applied = private / "cloudflare-real-ip.applied"
    try:
        last_good = file_bytes(applied, mode_mask=0o077)
    except FileNotFoundError:
        last_good = EMPTY_CONFIG
    candidate = config_for(owner["domain"], fetch_networks())
    if candidate == previous == last_good:
        return "unchanged"
    if hashlib.sha256(file_bytes(site)).hexdigest() != policy["siteSha256"]:
        raise ValueError("Standalone HTTPS vhost changed during Cloudflare refresh")
    if candidate != previous:
        replace_file(include, candidate, 0o644, preserve_label=True)
    try:
        nginx(binary, "-t")
        nginx(binary, "-s", "reload")
    except (OSError, subprocess.SubprocessError):
        if candidate != last_good:
            replace_file(include, last_good, 0o644, preserve_label=True)
            nginx(binary, "-t")
            nginx(binary, "-s", "reload")
        raise
    replace_file(applied, candidate, 0o600)
    return "active" if candidate != EMPTY_CONFIG else "direct"


def main() -> int:
    if os.geteuid() != 0:
        return 1
    private = Path(__file__).resolve().parent
    try:
        # Serialise this job even if it is started outside systemd.
        fd = os.open(private, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            print("Standalone Cloudflare real IP:", refresh(private.parent))
        finally:
            os.close(fd)
    except BlockingIOError:
        return 0
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(f"Standalone Cloudflare real IP refresh failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
