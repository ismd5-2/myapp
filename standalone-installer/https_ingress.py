#!/usr/bin/env python3
"""Create-only Nginx/aaPanel HTTPS integration for an owned first install.

The caller must finish first-admin creation while the app is still loopback-only.
Existing site files, certificates, firewall and SELinux enforcement are preserved.
"""
from __future__ import annotations

import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import time
import urllib.request

from deploy_engine import fqdn, PORT_LO, PORT_HI
from install_session import SessionError, run
from runtime_probe import NoRedirect, readiness_summary, accepted

STATE = Path("/var/lib/quangit-standalone-ingress")
CERT_NAME = "quangit-standalone"


def wait_route(opener, url, accept_response, *, timeout=30):
    """Nginx reload is asynchronous; old workers may briefly serve the old site."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with opener.open(url, timeout=min(5, max(0.1, deadline - time.monotonic()))) as response:
                if accept_response(response.status, response.read(16384)):
                    return
        except (OSError, http.client.HTTPException, ValueError):
            pass
        time.sleep(min(0.2, max(0, deadline - time.monotonic())))
    raise SessionError("Owned HTTP/HTTPS route did not become ready within the bounded wait")


def private_new(path: Path, data: bytes, mode=0o600) -> None:
    if path.parent.is_symlink() or not path.parent.is_dir():
        raise SessionError("Unsafe ingress parent directory")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
    with os.fdopen(fd, "wb") as output:
        output.write(data)
        os.fchmod(output.fileno(), mode)
        output.flush()
        os.fsync(output.fileno())


def context() -> tuple[str, Path]:
    panel = Path("/www/server/panel")
    if panel.exists():
        binary = Path("/www/server/nginx/sbin/nginx")
        configs = Path("/www/server/panel/vhost/nginx")
    else:
        binary = Path("/usr/sbin/nginx")
        configs = Path("/etc/nginx/conf.d")
    if (
        not binary.is_file()
        or not os.access(binary, os.X_OK)
        or not configs.is_dir()
        or configs.is_symlink()
        or configs.stat().st_uid != 0
        or configs.stat().st_mode & 0o022
    ):
        raise SessionError("Managed Nginx binary/config directory is unavailable")
    return str(binary), configs


def nginx_hash_bucket(domain: str, effective: str) -> int | None:
    fqdn(domain)
    # Ignore comments and quoted values while detecting an existing directive.
    tokens = re.findall(r""""(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\#[^\n]*|[;{}]|[^\s;{}"'\#]+""", effective)
    directive = True
    for token in tokens:
        if token.startswith("#"):
            continue
        if token in (";", "{", "}"):
            directive = True
        elif directive:
            if token.strip("\"'") == "server_names_hash_bucket_size":
                return None  # Existing tuning belongs to its operator, including aaPanel.
            directive = False
    # x86_64 ngx_hash_elt_t plus the terminating bucket pointer, aligned to 8.
    required = 16 + ((len(domain.encode("ascii")) + 2 + 7) // 8) * 8
    bucket = 64
    while bucket < required:
        bucket *= 2
    return bucket if bucket > 64 else None


def nginx_test(binary: str) -> None:
    try:
        run([binary, "-t"], timeout=30)
    except SessionError as error:
        cause = error.__cause__
        if isinstance(cause, subprocess.CalledProcessError) and b"could not build server_names_hash" in (
            cause.stderr or b""
        ):
            raise SessionError(
                "Existing Nginx server_names_hash_bucket_size cannot fit this hostname; "
                "increase that operator-owned setting separately"
            ) from error
        raise


def nginx_config(
    domain: str, port: int, webroot: Path, *, tls: bool, distribution_port=None, hash_bucket=None
) -> bytes:
    fqdn(domain)
    if (
        not PORT_LO <= port <= PORT_HI
        or not webroot.is_absolute()
        or not re.fullmatch(r"/[a-zA-Z0-9/_-]+", str(webroot))
    ):
        raise SessionError("Invalid ingress binding or webroot")
    if distribution_port not in (None, 8788):
        raise SessionError("Unexpected installer distribution listener")
    if hash_bucket is not None and (type(hash_bucket) is not int or hash_bucket not in (128, 256, 512)):
        raise SessionError("Unexpected Nginx hostname hash bucket size")
    acme = (
        "    location ^~ /.well-known/acme-challenge/ { root "
        + str(webroot)
        + "; default_type text/plain; try_files $uri =404; }\n"
    )
    text = "# Owned by QuangIT Standalone. Do not replace an existing site.\n"
    if hash_bucket is not None:
        text += "server_names_hash_bucket_size " + str(hash_bucket) + ";\n"
    text += "server {\n    listen 80;\n    server_name " + domain + ";\n" + acme
    if tls:
        text += (
            "    location / { return 301 https://$host$request_uri; }\n}\nserver {\n    listen 443 ssl;\n    server_name "
            + domain
            + ";\n"
        )
        text += "    ssl_certificate /etc/letsencrypt/live/" + CERT_NAME + "/fullchain.pem;\n"
        text += "    ssl_certificate_key /etc/letsencrypt/live/" + CERT_NAME + "/privkey.pem;\n"
        text += "    ssl_protocols TLSv1.2 TLSv1.3;\n"
        text += "    client_max_body_size 128m;\n"
        if distribution_port is not None:
            for route in ("= /install.sh", "^~ /quangit-installer/", "= /v2/", "^~ /v2/quangit-standalone/"):
                text += (
                    "    location "
                    + route
                    + " {\n        proxy_pass http://127.0.0.1:8788;\n        proxy_set_header Host $host;\n    }\n"
                )
        text += "    location / {\n"
        text += "        proxy_pass http://127.0.0.1:" + str(port) + ";\n"
        text += "        proxy_http_version 1.1;\n        proxy_set_header Host $host;\n        proxy_set_header X-Real-IP $remote_addr;\n"
        text += "        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n        proxy_set_header X-Forwarded-Proto https;\n"
        text += '        proxy_set_header Upgrade $http_upgrade;\n        proxy_set_header Connection "upgrade";\n'
        text += "        proxy_read_timeout 600s;\n    }\n}\n"
    else:
        # HTTP validation never exposes application setup, sessions or passwords.
        text += "    location / { return 503; }\n}\n"
    return text.encode()


def domain_is_owned(domain: str, effective: str) -> bool:
    for names in re.findall(r"(?m)^\s*server_name\s+([^;]+);", effective):
        for value in names.split():
            value = value.strip("\"'")
            if value.startswith("~"):
                raise SessionError("Existing regex vhost needs explicit domain-ownership review")
            if (
                value == domain
                or value.startswith("*.")
                and domain.endswith(value[1:])
                or value.startswith(".")
                and (domain == value[1:] or domain.endswith(value))
                or value.endswith(".*")
                and domain.startswith(value[:-1])
            ):
                return True
    return False


def site_hashes(folder: Path, exclude: Path | None = None) -> dict:
    return {
        str(file): hashlib.sha256(file.read_bytes()).hexdigest()
        for file in folder.rglob("*.conf")
        if file != exclude and file.is_file()
    }


def ensure_packages() -> None:
    if shutil.which("certbot") and (
        Path("/usr/sbin/nginx").is_file() or Path("/www/server/nginx/sbin/nginx").is_file()
    ):
        return
    packages = ["certbot"]
    if not Path("/www/server/panel").exists() and not Path("/usr/sbin/nginx").exists():
        # Refuse a listener that appeared since the first preflight.
        sockets = run(["ss", "-H", "-ltnp", "( sport = :80 or sport = :443 )"], timeout=20)
        if sockets.strip():
            raise SessionError("HTTP/HTTPS ports changed owner before Nginx installation")
        packages.append("nginx")
    if Path("/usr/bin/apt-get").is_file():
        run(["apt-get", "update"])
        run(["apt-get", "install", "-y", "--no-remove", "--no-install-recommends", *packages])
    elif Path("/usr/bin/dnf").is_file():
        if not shutil.which("certbot"):
            run(["dnf", "install", "-y", "epel-release"])
        run(["dnf", "install", "-y", *packages])
    else:
        raise SessionError("No supported signed package manager for HTTPS dependencies")
    if "nginx" in packages:
        run(["systemctl", "start", "nginx"], timeout=30)


def selinux_proxy(port: int) -> None:
    if not shutil.which("getenforce") or run(["getenforce"], timeout=10).strip() != b"Enforcing":
        return
    # A dedicated port type allows only this new app listener. Never enable a
    # global httpd networking boolean or disable SELinux.
    if not all(shutil.which(tool) for tool in ("semanage", "checkmodule", "semodule_package", "semodule")):
        run(["dnf", "install", "-y", "policycoreutils-python-utils", "checkpolicy", "policycoreutils"])
    if b"quangit_standalone" in run(["semodule", "-l"], timeout=30):
        raise SessionError("Existing standalone SELinux policy must not be overwritten")
    policy = b"module quangit_standalone 1.0;\nrequire { type httpd_t; attribute port_type; class tcp_socket name_connect; }\ntype quangit_standalone_port_t, port_type;\nallow httpd_t quangit_standalone_port_t:tcp_socket name_connect;\n"
    with tempfile.TemporaryDirectory(prefix="quangit-selinux-") as temp:
        base = Path(temp)
        package = compile_selinux_policy(base, policy)
        run(["semodule", "-i", str(package)], timeout=60)
        # -a deliberately fails if another owner already labels this exact port.
        run(["semanage", "port", "-a", "-t", "quangit_standalone_port_t", "-p", "tcp", str(port)], timeout=30)


def compile_selinux_policy(base: Path, policy: bytes) -> Path:
    # checkmodule requires the output basename to match the declared module.
    source, compiled, package = (base / ("quangit_standalone" + suffix) for suffix in (".te", ".mod", ".pp"))
    source.write_bytes(policy)
    run(["checkmodule", "-M", "-m", "-o", str(compiled), str(source)], timeout=30)
    run(["semodule_package", "-o", str(package), "-m", str(compiled)], timeout=30)
    return package


def install(
    domain: str,
    port: int,
    commit: str,
    *,
    state=STATE,
    renewal_dir=Path("/etc/letsencrypt/renewal"),
    units_dir=Path("/etc/systemd/system"),
) -> dict:
    domain = fqdn(domain)
    if os.geteuid() != 0 or not PORT_LO <= port <= PORT_HI or not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise SessionError("Invalid root/port/release ingress request")
    if state.exists() or state.is_symlink():
        raise SessionError("Existing ingress state requires recovery, never replacement")
    renewal = renewal_dir / (CERT_NAME + ".conf")
    if renewal.exists() or renewal.is_symlink():
        raise SessionError("Existing certificate ownership must not be adopted")
    for suffix in ("service", "timer"):
        unit = units_dir / ("quangit-standalone-cert-renew." + suffix)
        if unit.exists() or unit.is_symlink():
            raise SessionError("Existing renewal unit must not be overwritten")
    ensure_packages()
    binary, folder = context()
    nginx_test(binary)
    effective = run([binary, "-T"], timeout=30).decode(errors="replace")
    if domain_is_owned(domain, effective):
        raise SessionError("Domain already belongs to an existing Nginx site")
    site = folder / "quangit-standalone.conf"
    if site.exists() or site.is_symlink():
        raise SessionError("Standalone vhost name is already owned")
    hash_bucket = nginx_hash_bucket(domain, effective)
    before = site_hashes(folder)
    state.mkdir(mode=0o700)
    webroot = state / "acme"
    webroot.mkdir(mode=0o755)
    webroot.chmod(0o755)
    # Nginx must traverse only the public ACME path; keep private receipts in a
    # separate 0700 child. STATE itself is root-owned and never writable by Nginx.
    state.chmod(0o755)
    private = state / "private"
    private.mkdir(mode=0o700)
    challenge = webroot / ".well-known/acme-challenge"
    challenge.mkdir(parents=True, mode=0o755)
    challenge.parent.chmod(0o755)
    challenge.chmod(0o755)
    if shutil.which("getenforce") and run(["getenforce"], timeout=10).strip() == b"Enforcing":
        run(["chcon", "-R", "-t", "httpd_sys_content_t", str(webroot)], timeout=30)
    initial = nginx_config(domain, port, webroot, tls=False, hash_bucket=hash_bucket)
    private_new(
        private / "owner.json",
        json.dumps({"domain": domain, "commit": commit, "site": str(site)}, sort_keys=True).encode(),
    )
    private_new(site, initial, 0o644)
    owned_hash = hashlib.sha256(initial).hexdigest()
    try:
        nginx_test(binary)
        run([binary, "-s", "reload"], timeout=30)
        token = secrets.token_hex(24)
        probe = challenge / ("quangit-" + token)
        private_new(probe, token.encode(), 0o644)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        try:
            wait_route(
                opener,
                "http://" + domain + "/.well-known/acme-challenge/" + probe.name,
                lambda status, body: status == 200 and body == token.encode(),
            )
        finally:
            probe.unlink()
        certbot = shutil.which("certbot")
        run(
            [
                certbot,
                "certonly",
                "--webroot",
                "--webroot-path",
                str(webroot),
                "--cert-name",
                CERT_NAME,
                "--domain",
                domain,
                "--agree-tos",
                "--register-unsafely-without-email",
                "--non-interactive",
                "--keep-until-expiring",
            ],
            timeout=240,
        )
        selinux_proxy(port)
        final = nginx_config(domain, port, webroot, tls=True, hash_bucket=hash_bucket)
        if hashlib.sha256(site.read_bytes()).hexdigest() != owned_hash or site.is_symlink():
            raise SessionError("Owned vhost changed during certificate issuance")
        temporary = folder / ".quangit-standalone-next"
        private_new(temporary, final, 0o644)
        os.replace(temporary, site)
        owned_hash = hashlib.sha256(final).hexdigest()
        nginx_test(binary)
        run([binary, "-s", "reload"], timeout=30)
        wait_route(
            opener,
            "https://" + domain + "/api/system/ready",
            lambda status, body: accepted(readiness_summary(status, body, commit)),
        )
        if any(site_hashes(folder, site).get(name) != digest for name, digest in before.items()):
            raise SessionError("An existing Nginx site changed during installation")
        hook = private / "renew-hook.sh"
        private_new(
            hook, ("#!/bin/sh\nset -eu\n" + binary + " -t\n" + binary + " -s reload\n").encode(), 0o700
        )
        service = (
            "[Unit]\nDescription=Renew QuangIT Standalone certificate\n[Service]\nType=oneshot\nExecStart="
            + certbot
            + " renew --cert-name "
            + CERT_NAME
            + " --quiet --deploy-hook "
            + str(hook)
            + "\n"
        )
        timer = "[Unit]\nDescription=Schedule QuangIT Standalone certificate renewal\n[Timer]\nOnCalendar=daily\nRandomizedDelaySec=3600\nPersistent=true\n[Install]\nWantedBy=timers.target\n"
        for suffix, data in (("service", service), ("timer", timer)):
            private_new(units_dir / ("quangit-standalone-cert-renew." + suffix), data.encode(), 0o644)
        run(["systemctl", "daemon-reload"], timeout=30)
        run(["systemctl", "enable", "--now", "quangit-standalone-cert-renew.timer"], timeout=30)
        report = {
            "status": "ready-https",
            "domain": domain,
            "commit": commit,
            "existingSitesPreserved": True,
            "certificateRenewalScheduled": True,
            "publicExactShaReadiness": True,
            "selinuxDisabled": False,
        }
        private_new(private / "receipt.json", json.dumps(report, sort_keys=True).encode())
        return report
    except Exception as exc:
        # Remove only the exact newly owned file. Never stop unrelated services,
        # delete app volumes or remove an unrecognized/conflicting site.
        if (
            site.is_file()
            and not site.is_symlink()
            and hashlib.sha256(site.read_bytes()).hexdigest() == owned_hash
        ):
            site.unlink()
            nginx_test(binary)
            run([binary, "-s", "reload"], timeout=30)
        private_new(
            private / "failure.json", b'{"status":"manual-recovery-required","volumesRetained":true}\n'
        )
        raise SessionError(
            "HTTPS installation failed; only the owned site was rolled back, app data retained"
        ) from exc
