"""Create one owned Pusher vhost. Never replace an existing site or DNS record."""
from __future__ import annotations

import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import time
import urllib.request

WEBROOT = Path("/var/www/quangit-pusher")
SUPPLIED = Path("/etc/quangit-pusher/tls")
NAME = "quangit-pusher"
LIVE = Path("/etc/letsencrypt/live")
PANEL = Path("/www/server/panel")
TEMPLATE = Path(__file__).with_name("pusher.nginx.conf")
HEALTH = "/.well-known/quangit-pusher"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def cloudflare(options, host):
    """Explicit opt-in. No discovery of tokens, IP addresses or zones."""
    zone = options["zoneId"]
    address = ipaddress.ip_address(options["address"])
    if (not re.fullmatch("[0-9a-f]{32}", zone) or not address.is_global or
            address.is_multicast or not re.fullmatch(r"[a-zA-Z0-9_-]{10,256}", options["token"])):
        raise ValueError("invalid DNS settings")
    url = "https://api.cloudflare.com/client/v4/zones/" + zone + "/dns_records"
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def call(suffix, data=None):
        request = urllib.request.Request(url + suffix, data, {
            "Authorization": "Bearer " + options["token"], "Content-Type": "application/json"})
        with client.open(request, timeout=10) as response:
            result = json.loads(response.read(524288))
        if result.get("success") is not True:
            raise ValueError("DNS provider rejected request")
        return result["result"]

    records = call("?name=" + host + "&per_page=100")
    if not isinstance(records, list):
        raise ValueError("invalid DNS response")
    if records:
        return "existing" if any(row["type"] in ("A", "AAAA", "CNAME") for row in records) else "conflict"
    call("", json.dumps({"name": host, "type": "A" if address.version == 4 else "AAAA",
                         "content": str(address), "ttl": 1, "proxied": False}).encode())
    return "created"


def context():
    if PANEL.exists():
        return "/www/server/nginx/sbin/nginx", PANEL / "vhost/nginx"
    return "/usr/sbin/nginx", Path("/etc/nginx/conf.d")


def check_directory(path):
    info = path.lstat()
    if (path.resolve() != path or not stat.S_ISDIR(info.st_mode) or info.st_uid
            or info.st_mode & 0o022):
        raise ValueError("unsafe Pusher directory")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_site(binary, path, receipt, host, run):
    if os.path.lexists(path):
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid or info.st_mode & 0o022
                or not receipt.exists() or receipt.read_text() != digest(path.read_bytes())):
            raise ValueError("existing or edited vhost")
    effective = run(binary, "-T")
    parts = re.split(r"(?m)^# configuration file ([^\n]+):\n", effective)
    others = "".join(text for i, text in enumerate(parts) if i % 2 == 0 and (i == 0 or parts[i-1] != str(path)))
    for names in re.findall(r"\bserver_name\s+([^;]+);", others):
        for word in names.lower().split():
            name = word.strip("\"'")
            if (name == host or name.startswith("~") or name.startswith((".", "*."))
                    and host.endswith(name.lstrip("*")) or name.endswith(".*") and host.startswith(name[:-1])):
                raise ValueError("overlapping vhost")


def publish(binary, path, receipt, data, run, atomic, force=False):
    old = path.read_bytes() if path.exists() else None
    if old == data and not force:
        return
    if old is not None and digest(old) != receipt.read_text():
        raise ValueError("vhost was edited")
    atomic(path, data, 0o644)
    try:
        run(binary, "-t")
        if "# configuration file " + str(path) + ":" not in run(binary, "-T"):
            raise ValueError("inactive vhost directory")
        run(binary, "-s", "reload")
        time.sleep(0.5)  # Let the replacement Nginx workers begin accepting requests.
    except Exception:
        if old is None:
            path.unlink()
        else:
            atomic(path, old, 0o644)
        raise
    atomic(receipt, digest(data).encode())


def certificate(directory, host, seconds, run):
    cert, key = directory / "fullchain.pem", directory / "privkey.pem"
    if not cert.is_file() or not key.is_file():
        return False
    try:
        # OpenSSL exits immediately after -checkend, even when -checkhost was requested.
        args = ("openssl", "x509", "-in", str(cert), "-noout")
        run(*args, "-checkend", str(seconds))
        return "does match certificate" in run(*args, "-checkhost", host)
    except subprocess.CalledProcessError:
        return False


def curl(run, url, *flags):
    return run("curl", "--noproxy", "*", "--max-time", "8", "-fsS", *flags, url)


def challenge(host, run, atomic):
    directory = WEBROOT
    directory.parent.mkdir(exist_ok=True, mode=0o755)
    check_directory(directory.parent)
    for folder in [directory, directory / ".well-known", directory / ".well-known/acme-challenge"]:
        folder.mkdir(exist_ok=True, mode=0o755)
        check_directory(folder)
        folder.chmod(0o755)
    token = secrets.token_hex(24)
    probe = folder / token
    atomic(probe, token.encode(), 0o644)
    try:
        return curl(run, "http://" + host + "/.well-known/acme-challenge/" + token) == token
    except subprocess.SubprocessError:
        return False
    finally:
        probe.unlink(missing_ok=True)


def recent(path, seconds):
    return path.exists() and time.time() - path.stat().st_mtime < seconds


def ensure(site, options, home, operator, run, atomic):
    host = site["host"]
    offline = site["offline"]
    if host == "rt.localhost":
        return "local-only"
    binary, folder = context()
    check_directory(folder)
    path = folder / (NAME + ".conf")
    receipt = home / "vhost.sha256"
    check_site(binary, path, receipt, host, run)
    if not offline and "cloudflare" in options and not recent(home / "dns", 21600):
        status = cloudflare(options["cloudflare"], host)
        if status == "conflict":
            return "pending-dns-conflict"
        atomic(home / "dns", status.encode())
    http = """# Owned by QuangIT Pusher.
server {
    listen 80;
    server_name __HOST__;
    access_log off;
    error_log /dev/null crit;
    location ^~ /.well-known/acme-challenge/ { root __ROOT__; }
    location / { return 404; }
}
""".replace("__HOST__", host).replace("__ROOT__", str(WEBROOT))
    if Path("/proc/net/if_inet6").exists():
        http = http.replace("listen 80;", "listen 80;\n    listen [::]:80;")
    managed = LIVE / NAME
    source = next((d for d in (SUPPLIED, LIVE / host, managed) if certificate(d, host, 86400, run)), None)
    if source is None and (offline or SUPPLIED.exists()):
        return "pending-local-tls"
    if not offline and (source is None or source == managed and not certificate(managed, host, 1814400, run)):
        # While renewing, keep the currently serving HTTPS site in place.
        if not path.exists():
            publish(binary, path, receipt, http.encode(), run, atomic)
        if not recent(home / "acme", 21600):
            if not challenge(host, run, atomic):
                return "pending-dns-or-http"
            if managed.exists() and not (home / "issued").exists():
                return "pending-certificate-ownership"
            atomic(home / "acme", b"attempt")
            run("certbot", "certonly", "--webroot", "-w", str(WEBROOT), "--non-interactive",
                "--agree-tos", "--register-unsafely-without-email", "--keep-until-expiring",
                "--cert-name", NAME, "-d", host, timeout=180)
            atomic(home / "issued", host.encode())
        if not certificate(managed, host, 86400, run):
            return "pending-acme"
        source = managed
    cert = source / "fullchain.pem"
    tls = (TEMPLATE.read_text().replace("__HOST__", host).replace("__CERT__", str(cert))
           .replace("__KEY__", str(source / "privkey.pem")))
    if Path("/proc/net/if_inet6").exists():
        tls = tls.replace("listen 443 ssl;", "listen 443 ssl;\n    listen [::]:443 ssl;")
    fingerprint = digest(cert.read_bytes())
    loaded = home / "loaded.sha256"
    publish(binary, path, receipt, (http + tls).encode(), run, atomic,
            force=not loaded.exists() or loaded.read_text() != fingerprint)
    atomic(loaded, fingerprint.encode())
    url = "https://" + host + HEALTH
    flags = ["--resolve", host + ":443:127.0.0.1"]
    if offline:
        flags += ["--cacert", str(cert)]
    if curl(run, url, *flags) != NAME or not offline and curl(run, url) != NAME:
        return "pending-https"
    atomic(operator / "ready", (host + "\n").encode(), 0o644)
    return "ready"
