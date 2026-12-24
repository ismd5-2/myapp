"""Install one dedicated, managed Realtime vhost using a previously issued certificate."""
import fcntl
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

SITE = Path("/etc/nginx/conf.d/quangit-realtime.conf")
TEMPLATE = Path(__file__).resolve().parents[1] / "deploy/nginx.realtime.conf"
MARK = b"# QuangIT Realtime managed v1\n"


def run(*args):
    return subprocess.run(args, check=True, capture_output=True, timeout=20).stdout


def write(site, data):
    with tempfile.NamedTemporaryFile(dir=site.parent, delete=False) as tmp:
        tmp.write(data)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, site)


def render(host, cert, key):
    if not re.fullmatch(r"(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host):
        raise ValueError("Invalid dedicated name")
    for path in [cert, key]:
        if not re.fullmatch(r"/[a-zA-Z0-9_/.-]+", path) or not Path(path).is_file():
            raise ValueError("Invalid certificate path")
    run("openssl", "x509", "-in", cert, "-noout", "-checkend", "86400")
    info = run("openssl", "x509", "-in", cert, "-noout", "-checkhost", host)
    if b"does match certificate" not in info:
        raise ValueError("Certificate hostname mismatch")
    return MARK + TEMPLATE.read_text().replace("__HOST__", host).replace(
        "__CERT__", cert).replace("__KEY__", key).encode()


def apply(site, candidate):
    if site.is_symlink():
        raise ValueError("Refusing a symlink")
    before = site.read_bytes() if site.exists() else None
    if before is not None and not before.startswith(MARK):
        raise ValueError("Refusing unmanaged configuration")
    if candidate == before:
        run("nginx", "-t")
        return
    if before is not None:
        write(site.with_suffix(".bak"), before)
    try:
        if candidate is None:
            site.unlink()
        else:
            write(site, candidate)
        test = subprocess.run(["nginx", "-t"], capture_output=True, check=True, timeout=20)
        if b"conflicting server name" in test.stderr:
            raise ValueError("Duplicate vhost")
        if candidate and candidate.strip() not in run("nginx", "-T"):
            raise ValueError("Managed vhost is outside active includes")
        run("nginx", "-s", "reload")
    except Exception:
        if before is None:
            site.unlink(missing_ok=True)
        else:
            write(site, before)
        run("nginx", "-t")
        run("nginx", "-s", "reload")
        raise


if __name__ == "__main__":
    with open("/run/lock/quangit-realtime-nginx.lock", "a", encoding="ascii") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if sys.argv[1:] == ["remove"]:
            apply(SITE, None)
        elif len(sys.argv) == 5 and sys.argv[1] == "install":
            apply(SITE, render(*sys.argv[2:]))
        else:
            sys.exit("Usage: install hostname fullchain.pem privkey.pem | remove")
