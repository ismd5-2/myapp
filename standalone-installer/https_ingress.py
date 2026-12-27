#!/usr/bin/env python3
"""Create-only Nginx/aaPanel HTTPS integration for an owned first install.

The existing web /setup middleware handles first-administrator creation.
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
import socket
import ssl
import subprocess
import tempfile
import time
import urllib.request

import cloudflare_real_ip
import nginx_update
from deploy_engine import fqdn, installed_project, PORT_LO, PORT_HI
from install_session import SessionError, run
from runtime_probe import NoRedirect, readiness_summary, accepted

CERT_NAME = installed_project()
STATE = Path("/var/lib") / (CERT_NAME + "-ingress")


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
    domain: str, port: int, webroot: Path, *, tls: bool, distribution_port=None, hash_bucket=None, local_tls=False,
    cloudflare_real_ip_enabled=False, notifyvn=True, static_pages=False,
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
    text = "# Owned by Application Standalone. Do not replace an existing site.\n"
    if hash_bucket is not None:
        text += "server_names_hash_bucket_size " + str(hash_bucket) + ";\n"
    text += "server {\n    listen 80;\n    server_name " + domain + ";\n" + acme
    if tls:
        text += (
            "    location / { return 301 https://$host$request_uri; }\n}\nserver {\n    listen 443 ssl;\n    server_name "
            + domain
            + ";\n"
        )
        if local_tls:
            cert_dir = webroot.parent / "private"
            text += f"    ssl_certificate {cert_dir}/certificate.pem;\n"
            text += f"    ssl_certificate_key {cert_dir}/key.pem;\n"
        else:
            text += "    ssl_certificate /etc/letsencrypt/live/" + CERT_NAME + "/fullchain.pem;\n"
            text += "    ssl_certificate_key /etc/letsencrypt/live/" + CERT_NAME + "/privkey.pem;\n"
        text += "    ssl_protocols TLSv1.2 TLSv1.3;\n"
        text += "    client_max_body_size 128m;\n"
        if cloudflare_real_ip_enabled:
            text += f"    include {webroot / cloudflare_real_ip.INCLUDE};\n"
        if distribution_port is not None:
            for route in ("= /install.sh", "^~ /ismd5-installer/", "^~ /quangit-installer/", "= /v2/",
                          "^~ /v2/ismd5-standalone/", "^~ /v2/quangit-standalone/"):
                text += (
                    "    location "
                    + route
                    + " {\n        proxy_pass http://127.0.0.1:8788;\n        proxy_set_header Host $host;\n    }\n"
                )
        if static_pages:
            # Only Nginx-generated failures use these pages. Upstream status and API bodies pass through.
            for code in (502, 503, 504):
                text += (
                    f"    location = /_error/{code}.html {{\n"
                    f"        internal; root /var/lib/{CERT_NAME}-error-pages;\n"
                    f"        disable_symlinks on; try_files /{code}.html ={code};\n"
                    "        default_type text/html; charset utf-8;\n"
                    '        add_header Cache-Control "no-store" always;\n'
                    '        add_header X-Content-Type-Options "nosniff" always;\n'
                    '        add_header Content-Security-Policy "default-src \'none\'; style-src \'unsafe-inline\'; '
                    'script-src \'unsafe-inline\'; connect-src \'self\'; base-uri \'none\'; frame-ancestors \'none\'" always;\n'
                    "    }\n"
                )
        route_start = len(text)
        text += "    location / {\n"
        text += "        proxy_pass http://127.0.0.1:" + str(port) + ";\n"
        text += "        proxy_http_version 1.1;\n        proxy_set_header Host $host;\n        proxy_set_header X-Real-IP $remote_addr;\n"
        forwarded_for = "$remote_addr" if cloudflare_real_ip_enabled else "$proxy_add_x_forwarded_for"
        text += f"        proxy_set_header X-Forwarded-For {forwarded_for};\n        proxy_set_header X-Forwarded-Proto https;\n"
        text += '        proxy_set_header Upgrade $http_upgrade;\n        proxy_set_header Connection "upgrade";\n'
        text += "        proxy_read_timeout 600s;\n    }\n"
        if static_pages:
            route = text[route_start:]
            rules = "".join(f"        error_page {code} /_error/{code}.html;\n" for code in (502, 503, 504))
            text = text[:route_start] + route.replace("location / {\n", "location / {\n" + rules, 1)
            route_start = len(text)
            text += route.replace("location / {", "location ^~ /api/ {", 1)
        if notifyvn:
            # Keep every proxy and trusted-IP setting identical to the application route.
            text += text[route_start:].replace(
                "location ^~ /api/ {" if static_pages else "location / {",
                "location = /api/core/v1/notifyvn/events {\n"
                "        proxy_buffering off;\n        proxy_pass_header X-Accel-Buffering;", 1,
            )
        text += "}\n"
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
    ensure_https_packages()
    try:
        nginx_update.ensure(nginx_update.PANEL if Path("/www/server/panel").exists() else nginx_update.SYSTEM)
    except nginx_update.SetupError as exc:
        raise SessionError(str(exc)) from exc


def ensure_https_packages() -> None:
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
        run(["systemctl", "enable", "--now", "nginx"], timeout=30)


def selinux_proxy(port: int) -> None:
    if not shutil.which("getenforce") or run(["getenforce"], timeout=10).strip() != b"Enforcing":
        return
    # A dedicated port type allows only this new app listener. Never enable a
    # global httpd networking boolean or disable SELinux.
    if not all(shutil.which(tool) for tool in ("semanage", "checkmodule", "semodule_package", "semodule")):
        run(["dnf", "install", "-y", "policycoreutils-python-utils", "checkpolicy", "policycoreutils"])
    existing = b"ismd5_standalone" in run(["semodule", "-l"], timeout=30)
    policy = b"module ismd5_standalone 1.0;\nrequire { type httpd_t; attribute port_type; class tcp_socket name_connect; }\ntype ismd5_standalone_port_t, port_type;\nallow httpd_t ismd5_standalone_port_t:tcp_socket name_connect;\n"
    with tempfile.TemporaryDirectory(prefix="ismd5-selinux-") as temp:
        base = Path(temp)
        package = compile_selinux_policy(base, policy)
        if existing:
            # Compare the actual installed HLL package to the exact trusted
            # one-port policy, never adopt or overwrite a module by name alone.
            entries = [
                line.split()
                for line in run(["semodule", "-lfull"], timeout=30).decode().splitlines()
                if "ismd5_standalone" in line.split()
            ]
            if (
                len(entries) != 1
                or entries[0][:3] != ["400", "ismd5_standalone", "pp"]
                or "disabled" in entries[0]
            ):
                raise SessionError("Existing standalone SELinux module requires ownership review")
            exported = base / "installed"
            exported.mkdir(mode=0o700)
            run(
                ["semodule", "--hll", "-X", "400", "--extract", "ismd5_standalone"],
                cwd=exported,
                timeout=30,
            )
            installed = exported / "ismd5_standalone.pp"
            if (
                installed.is_symlink()
                or not installed.is_file()
                or installed.read_bytes() != package.read_bytes()
            ):
                raise SessionError("Installed SELinux policy differs from the scoped installer policy")
            labels = [
                line.split()
                for line in run(["semanage", "port", "-l"], timeout=30).decode().splitlines()
                if line.split() and line.split()[0] == "ismd5_standalone_port_t"
            ]
            if labels == [["ismd5_standalone_port_t", "tcp", str(port)]]:
                return
            if labels:
                raise SessionError("Existing SELinux port mapping is not owned by this listener")
        else:
            run(["semodule", "-i", str(package)], timeout=60)
        # -a deliberately fails if another owner already labels this exact port.
        run(["semanage", "port", "-a", "-t", "ismd5_standalone_port_t", "-p", "tcp", str(port)], timeout=30)


def compile_selinux_policy(base: Path, policy: bytes) -> Path:
    # checkmodule requires the output basename to match the declared module.
    source, compiled, package = (base / ("ismd5_standalone" + suffix) for suffix in (".te", ".mod", ".pp"))
    source.write_bytes(policy)
    run(["checkmodule", "-M", "-m", "-o", str(compiled), str(source)], timeout=30)
    run(["semodule_package", "-o", str(package), "-m", str(compiled)], timeout=30)
    return package


def renewal_units(binary: str, certbot: str, hook: Path) -> dict[str, str]:
    service = (
        "[Unit]\nDescription=Renew Application Standalone certificate\n[Service]\nType=oneshot\nExecStart="
        + certbot
        + " renew --cert-name "
        + CERT_NAME
        + " --quiet --deploy-hook "
        + str(hook)
        + "\n"
    )
    timer = "[Unit]\nDescription=Schedule Application Standalone certificate renewal\n[Timer]\nOnCalendar=daily\nRandomizedDelaySec=3600\nPersistent=true\n[Install]\nWantedBy=timers.target\n"
    return {"service": service, "timer": timer}


def retry_failed_ingress(
    state: Path, domain: str, commit: str, site: Path, renewal: Path, units_dir: Path, *, local_tls=False
) -> bool:
    """Archive one verified failed attempt; preserve app data and certificates."""
    from install_recovery import private_json

    if (
        state.is_symlink()
        or state.resolve() != state
        or state.stat().st_uid != os.geteuid()
        or state.stat().st_mode & 0o022
    ):
        raise SessionError("Unsafe HTTPS recovery state")
    private = state / "private"
    if (
        private.is_symlink()
        or not private.is_dir()
        or private.stat().st_uid != os.geteuid()
        or private.stat().st_mode & 0o077
    ):
        raise SessionError("HTTPS recovery metadata directory is not owner-private")
    owner = private_json(state / "private/owner.json")
    if owner != {"domain": domain, "commit": commit, "site": str(site)}:
        raise SessionError("HTTPS recovery ownership does not match the installation")
    failure = private_json(state / "private/failure.json")
    if failure.get("volumesRetained") is not True or (state / "private/receipt.json").exists():
        raise SessionError("HTTPS recovery requires a failed owned checkpoint")
    if site.exists() or site.is_symlink():
        raise SessionError("A vhost still exists; recovery refuses to overwrite it")
    # An issued certificate belongs to this attempt only when Certbot's actual
    # webroot/domain mapping matches the owned checkpoint. Never adopt by name.
    owned_certificate = False
    if renewal.exists() or renewal.is_symlink():
        info = renewal.lstat()
        if renewal.is_symlink() or info.st_uid != os.geteuid() or info.st_mode & 0o022:
            raise SessionError("Unsafe certificate recovery configuration")
        config = renewal.read_text()
        if not re.search(r"(?m)^authenticator\s*=\s*webroot\s*$", config) or not re.search(
            r"(?m)^" + re.escape(domain) + r"\s*=\s*" + re.escape(str(state / "acme")) + r"\s*$", config
        ):
            raise SessionError("Certificate does not belong to this failed HTTPS attempt")
        if re.search(r"(?m)^\s*(?:pre_hook|post_hook|renew_hook|deploy_hook)\s*=", config):
            raise SessionError("Unrecognized certificate hooks require operator review")
        certificate_root = renewal.parent.parent
        archive = certificate_root / "archive" / CERT_NAME
        live = certificate_root / "live" / CERT_NAME
        paths = {
            "archive_dir": archive,
            **{key: live / (key + ".pem") for key in ("cert", "privkey", "chain", "fullchain")},
        }
        for key, path in paths.items():
            if not re.search(r"(?m)^" + key + r"\s*=\s*" + re.escape(str(path)) + r"\s*$", config):
                raise SessionError("Certificate lineage differs from the owned Certbot paths")
        if (
            archive.is_symlink()
            or archive.resolve() != archive
            or not archive.is_dir()
            or archive.stat().st_uid != os.geteuid()
            or archive.stat().st_mode & 0o022
        ):
            raise SessionError("Unsafe certificate archive")
        for key in ("cert", "privkey", "chain", "fullchain"):
            path = paths[key].resolve()
            if (
                path.parent != archive
                or not path.is_file()
                or path.stat().st_uid != os.geteuid()
                or path.stat().st_mode & (0o077 if key == "privkey" else 0o022)
            ):
                raise SessionError("Unsafe certificate lineage file")
        matched = run(
            ["openssl", "x509", "-in", str(paths["cert"]), "-noout", "-checkhost", domain], timeout=30
        ).strip()
        # OpenSSL 3.0 can exit zero for a hostname mismatch. Require its explicit
        # positive result too, rather than relying only on the process status.
        if matched != ("Hostname " + domain + " does match certificate").encode():
            raise SessionError("Certificate hostname does not match this installation")
        owned_certificate = True
    for item in state.rglob("*"):
        if item.is_symlink() or item.stat().st_uid != os.geteuid() or item.stat().st_mode & 0o022:
            raise SessionError("Unsafe file in HTTPS recovery state")
    hook = state / "private/renew-hook.sh"
    binary, _ = context()
    certbot = shutil.which("certbot")
    if not certbot and not local_tls:
        raise SessionError("Certbot is required to verify renewal recovery")
    expected_hook = ("#!/bin/sh\nset -eu\n" + binary + " -t\n" + binary + " -s reload\n").encode()
    if hook.exists() and hook.read_bytes() != expected_hook:
        raise SessionError("Renewal hook was changed; recovery refused")
    owned_units = {}
    units = {} if local_tls else renewal_units(binary, certbot, hook)
    for suffix, data in units.items():
        unit = units_dir / (CERT_NAME + "-cert-renew." + suffix)
        if not (unit.exists() or unit.is_symlink()):
            continue
        info = unit.lstat()
        if (
            unit.is_symlink()
            or info.st_uid != os.geteuid()
            or info.st_mode & 0o022
            or unit.read_bytes() not in {data.encode(), data.replace("Application", "ISMD5").encode(), data.replace("Application", "QuangIT").encode()}
            or not hook.is_file()
        ):
            raise SessionError("Renewal unit is not owned by this failed installation")
        owned_units[unit] = unit.read_bytes()
    history = state / "private/attempts" / secrets.token_hex(12)
    history.mkdir(mode=0o700, parents=True)
    for name in ("owner.json", "failure.json"):
        private_new(history / name, (state / "private" / name).read_bytes())
    if any(unit.suffix == ".timer" for unit in owned_units):
        run(["systemctl", "daemon-reload"], timeout=30)
        run(["systemctl", "disable", "--now", CERT_NAME + "-cert-renew.timer"], timeout=30)
    for unit, data in owned_units.items():
        if unit.is_symlink() or unit.read_bytes() != data:
            raise SessionError("Renewal unit changed during recovery")
        unit.rename(history / unit.name)
    if hook.exists():
        hook.rename(history / hook.name)
    if owned_units:
        run(["systemctl", "daemon-reload"], timeout=30)
    return owned_certificate


def ready_ingress(domain, commit, state, *, local_tls=False):
    if local_tls:
        ca = state / "private/ca.pem"
        context = ssl.create_default_context(cafile=str(ca) if ca.is_file() else None)

        class LoopbackHTTPS(http.client.HTTPSConnection):
            def connect(self):
                sock = socket.create_connection(("127.0.0.1", 443), self.timeout)
                try:
                    self.sock = context.wrap_socket(sock, server_hostname=self.host)
                except Exception:
                    sock.close()
                    raise

        class LoopbackHandler(urllib.request.HTTPSHandler):
            def https_open(self, request):
                return self.do_open(LoopbackHTTPS, request)

        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(), LoopbackHandler())
    else:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    wait_route(
        opener,
        "https://" + domain + "/api/system/ready",
        lambda status, body: accepted(readiness_summary(status, body, commit)),
    )


def completed(domain: str, port: int, commit: str, *, state=STATE) -> dict | None:
    """Verify a completed owned site without taking it over or rewriting it."""
    from install_recovery import private_json

    receipt = state / "private/receipt.json"
    if not receipt.exists():
        return None
    binary, folder = context()
    site = folder / (CERT_NAME + ".conf")
    owner = private_json(state / "private/owner.json")
    report = private_json(receipt)
    if (
        owner != {"domain": domain, "commit": commit, "site": str(site)}
        or report.get("domain") != domain
        or report.get("commit") != commit
        or report.get("status") != "ready-https"
    ):
        raise SessionError("Completed HTTPS checkpoint belongs to another installation")
    if (
        site.is_symlink()
        or not site.is_file()
        or site.stat().st_uid != os.geteuid()
        or site.stat().st_mode & 0o022
    ):
        raise SessionError("Completed HTTPS site has unsafe ownership")
    local = report.get("caMode") == "supplied"
    candidates = {
        nginx_config(
            domain, port, state / "acme", tls=True, hash_bucket=bucket, local_tls=local,
            cloudflare_real_ip_enabled="cloudflareRealIp" in report, notifyvn=notifyvn,
            static_pages=report.get("staticErrorPages") is True,
        )
        for bucket in (None, 128, 256, 512)
        for notifyvn in (True, False)  # Pre-1.146.2 receipts pin the original vhost digest.
    }
    # Historical owned sites differ only in this comment; never rewrite them
    # merely to recognize an already completed installation.
    candidates |= {
        data.replace(b"Owned by Application Standalone.", b"Owned by ISMD5 Standalone.", 1)
        for data in candidates
    }
    if site.read_bytes() not in candidates:
        raise SessionError("Completed HTTPS site was changed; recovery refuses to overwrite it")
    nginx_test(binary)
    ready_ingress(domain, commit, state, local_tls=local)
    return {**report, "alreadyInstalled": True}


def install(
    domain: str,
    port: int,
    commit: str,
    *,
    state=STATE,
    renewal_dir=Path("/etc/letsencrypt/renewal"),
    units_dir=Path("/etc/systemd/system"),
    recover=False,
    local_tls=None,
    static_pages=None,
) -> dict:
    domain = fqdn(domain)
    if os.geteuid() != 0 or not PORT_LO <= port <= PORT_HI or not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise SessionError("Invalid root/port/release ingress request")
    if static_pages is None:
        static_pages = not recover
    renewal = renewal_dir / (CERT_NAME + ".conf")
    owned_certificate = False
    recovering = state.exists() or state.is_symlink()
    if recovering:
        if not recover:
            raise SessionError("Existing ingress state requires recovery, never replacement")
        _, folder = context()
        recovery_options = {"local_tls": True} if local_tls else {}
        owned_certificate = retry_failed_ingress(
            state, domain, commit, folder / (CERT_NAME + ".conf"), renewal, units_dir, **recovery_options
        )
    if (renewal.exists() or renewal.is_symlink()) and not owned_certificate:
        raise SessionError("Existing certificate ownership must not be adopted")
    for suffix in ("service", "timer"):
        unit = units_dir / (CERT_NAME + "-cert-renew." + suffix)
        if unit.exists() or unit.is_symlink():
            raise SessionError("Existing renewal unit must not be overwritten")
    if not local_tls:
        if not recovering and any(
            os.path.lexists(units_dir / f"{cloudflare_real_ip.SERVICE}.{suffix}")
            for suffix in ("service", "timer")
        ):
            raise SessionError("Existing Cloudflare Real IP unit must not be overwritten")
        ensure_packages()
    binary, folder = context()
    nginx_test(binary)
    effective = run([binary, "-T"], timeout=30).decode(errors="replace")
    if domain_is_owned(domain, effective):
        raise SessionError("Domain already belongs to an existing Nginx site")
    site = folder / (CERT_NAME + ".conf")
    if site.exists() or site.is_symlink():
        raise SessionError("Standalone vhost name is already owned")
    hash_bucket = nginx_hash_bucket(domain, effective)
    before = site_hashes(folder)
    state.mkdir(mode=0o700, exist_ok=recovering)
    webroot = state / "acme"
    webroot.mkdir(mode=0o755, exist_ok=recovering)
    webroot.chmod(0o755)
    # Nginx must traverse only the public ACME path; keep private receipts in a
    # separate 0700 child. STATE itself is root-owned and never writable by Nginx.
    state.chmod(0o755)
    private = state / "private"
    private.mkdir(mode=0o700, exist_ok=recovering)
    challenge = webroot / ".well-known/acme-challenge"
    challenge.mkdir(parents=True, mode=0o755, exist_ok=recovering)
    challenge.parent.chmod(0o755)
    challenge.chmod(0o755)
    enforcing = shutil.which("getenforce") and run(["getenforce"], timeout=10).strip() == b"Enforcing"
    if enforcing:
        run(["chcon", "-R", "-t", "httpd_sys_content_t", str(webroot)], timeout=30)
    if local_tls:
        for name, source in local_tls.items():
            if name not in {"certificate", "key", "ca"}:
                raise SessionError("Unknown local TLS file")
            path = private / (name + ".pem")
            if path.is_file() and recovering:
                if path.read_bytes() != source.read_bytes():
                    raise SessionError("Offline recovery requires the original TLS files")
            else:
                private_new(path, source.read_bytes())
    initial = nginx_config(domain, port, webroot, tls=False, hash_bucket=hash_bucket)
    if not recovering:
        private_new(
            private / "owner.json",
            json.dumps({"domain": domain, "commit": commit, "site": str(site)}, sort_keys=True).encode(),
        )
    private_new(site, initial, 0o644)
    owned_hash = hashlib.sha256(initial).hexdigest()
    try:
        nginx_test(binary)
        run([binary, "-s", "reload"], timeout=30)
        if not local_tls:
            token = secrets.token_hex(24)
            probe = challenge / ("ismd5-" + token)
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
        if not local_tls:
            include = webroot / cloudflare_real_ip.INCLUDE
            cloudflare_real_ip.create_owned(
                include, cloudflare_real_ip.EMPTY_CONFIG, private_new, retry=recovering, mode=0o644,
            )
            if enforcing:
                run(["chcon", "--reference=" + str(webroot), str(include)], timeout=30)
        final = nginx_config(
            domain, port, webroot, tls=True, hash_bucket=hash_bucket, local_tls=bool(local_tls),
            cloudflare_real_ip_enabled=not local_tls, static_pages=static_pages,
        )
        if hashlib.sha256(site.read_bytes()).hexdigest() != owned_hash or site.is_symlink():
            raise SessionError("Owned vhost changed during certificate issuance")
        temporary = folder / ".ismd5-standalone-next"
        private_new(temporary, final, 0o644)
        os.replace(temporary, site)
        owned_hash = hashlib.sha256(final).hexdigest()
        nginx_test(binary)
        run([binary, "-s", "reload"], timeout=30)
        ready_ingress(domain, commit, state, local_tls=bool(local_tls))
        if any(site_hashes(folder, site).get(name) != digest for name, digest in before.items()):
            raise SessionError("An existing Nginx site changed during installation")
        if not local_tls:
            hook = private / "renew-hook.sh"
            private_new(
                hook, ("#!/bin/sh\nset -eu\n" + binary + " -t\n" + binary + " -s reload\n").encode(), 0o700
            )
            for suffix, data in renewal_units(binary, certbot, hook).items():
                private_new(units_dir / (CERT_NAME + "-cert-renew." + suffix), data.encode(), 0o644)
            worker = private / "cloudflare_real_ip.py"
            cloudflare_real_ip.create_owned(
                worker, Path(cloudflare_real_ip.__file__).read_bytes(), private_new, retry=recovering,
            )
            for suffix, data in cloudflare_real_ip.unit_contents(worker).items():
                cloudflare_real_ip.create_owned(
                    units_dir / f"{cloudflare_real_ip.SERVICE}.{suffix}",
                    data, private_new, retry=recovering, mode=0o644,
                )
            run(["systemctl", "daemon-reload"], timeout=30)
            run(["systemctl", "enable", "--now", CERT_NAME + "-cert-renew.timer"], timeout=30)
            run(["systemctl", "enable", "--now", cloudflare_real_ip.SERVICE + ".timer"], timeout=30)
        report = {
            "status": "ready-https",
            "domain": domain,
            "commit": commit,
            "existingSitesPreserved": True,
            **({"staticErrorPages": True} if static_pages else {}),
            "certificateRenewalScheduled": not local_tls,
            "publicExactShaReadiness": not local_tls,
            **({"caMode": "supplied", "localExactShaReadiness": True} if local_tls else {}),
            **({} if local_tls else {"cloudflareRealIp": {"binary": binary, "siteSha256": owned_hash}}),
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
        failure_next = private / (".failure-" + secrets.token_hex(12))
        private_new(failure_next, b'{"status":"resume-required","volumesRetained":true}\n')
        os.replace(failure_next, private / "failure.json")
        raise SessionError(
            "HTTPS installation failed. Correct DNS/ports and rerun the installer to resume; data retained"
        ) from exc
