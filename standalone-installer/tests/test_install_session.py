"""Installer orchestration/HTTP tests; all package and service writes isolated."""

import argparse
import contextlib
import gzip
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
import subprocess
from pathlib import Path
import sys
import tempfile
import threading
import unittest
import urllib.request
from unittest.mock import patch, MagicMock

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import install_session as session
import https_ingress as ingress
import nginx_update as njs
import cloudflare_real_ip as real_ip
import vpn_host

SHA = "a" * 40


class SessionTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="ismd5-session-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.statement = {"commit": SHA, "zipSha256": "b" * 64}
        self.archive = self.root / "release.zip"
        state = patch.object(ingress, "STATE", self.root / "ingress-state")
        state.start()
        self.addCleanup(state.stop)

    def test_existing_ingress_blocks_fresh_install_before_consent_or_packages(self):
        ingress.STATE.mkdir()
        with patch.object(session.os, "geteuid", return_value=0), patch.dict(
            os.environ, {}, clear=True
        ), patch.object(session.workflow, "build_workflow", return_value={}), patch.object(
            session, "authorize_local_lab"
        ) as authorize, patch.object(
            session, "ensure_docker"
        ) as docker, self.assertRaises(
            session.SessionError
        ):
            session.install(self.statement, self.archive, "lab.example.com", confirm=lambda _: "y")
        authorize.assert_not_called()
        docker.assert_not_called()

    def test_cancel_happens_before_packages_marker_or_app_changes(self):
        with patch.object(session.os, "geteuid", return_value=0), patch.dict(
            os.environ, {}, clear=True
        ), patch.object(session.workflow, "build_workflow", return_value={}), patch.object(
            session, "authorize_local_lab"
        ) as authorize, patch.object(
            session, "ensure_docker"
        ) as docker, patch.object(
            session.apply_engine, "apply"
        ) as apply, patch.object(vpn_host, "provision") as vpn:
            with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(session.SessionError):
                session.install(self.statement, self.archive, "lab.example.com", confirm=lambda _: "cancel")
        authorize.assert_not_called()
        docker.assert_not_called()
        apply.assert_not_called()
        vpn.assert_not_called()

    def test_public_flow_rejects_fixture_environment_and_nonroot(self):
        with patch.object(session.os, "geteuid", return_value=1000), self.assertRaises(session.SessionError):
            session.install(self.statement, self.archive, "lab.example.com")
        with patch.object(session.os, "geteuid", return_value=0), patch.dict(
            os.environ, {"ISMD5_INSTALLER_TESTING": "1"}
        ), self.assertRaises(session.SessionError):
            session.install(self.statement, self.archive, "lab.example.com")

    def test_yes_installs_https_then_defers_admin_to_web_setup(self):
        events = []
        with patch.object(session.os, "geteuid", return_value=0), patch.dict(
            os.environ, {}, clear=True
        ), patch.object(session.workflow, "build_workflow", return_value={}) as workflow_mock, patch.object(
            session, "authorize_local_lab", side_effect=lambda: events.append("consent")
        ), patch.object(
            session, "ensure_docker", side_effect=lambda _: events.append("docker")
        ), patch.object(
            session.apply_engine, "apply", return_value={"appBinding": "127.0.0.1:39080"}
        ) as apply_mock, patch.object(vpn_host, "current") as current, patch.object(
            vpn_host, "install", side_effect=lambda _: events.append("vpn") or "managed"
        ) as install_vpn, patch.object(vpn_host, "run"), patch(
            "pusher_host.provision", return_value="ready"
        ) as pusher, patch(
            "pusher_host.hostname", return_value="rt.lab.example.com"
        ), patch.object(
            ingress, "install", side_effect=lambda *a: events.append("https") or {}
        ), contextlib.redirect_stdout(
            io.StringIO()
        ) as output:
            prompts = []
            result = session.install(
                self.statement, self.archive, "lab.example.com", confirm=lambda p: prompts.append(p) or "Y"
            )
        self.assertFalse(hasattr(session, "admin_input"))
        self.assertFalse(hasattr(session, "create_admin"))
        self.assertEqual(prompts, ["Bạn xác nhận cài đặt? [y/n]: "])
        pusher.assert_called_once_with(session.apply_engine.PROJECT, "rt.lab.example.com", False)
        self.assertTrue(workflow_mock.call_args.args[0].static_pages)
        self.assertTrue(apply_mock.call_args.args[0].static_pages)
        self.assertEqual(result["pusher"], "ready")
        current.assert_called_once_with(session.apply_engine.PROJECT)
        install_vpn.assert_called_once_with(session.apply_engine.PROJECT)
        self.assertEqual(result["vpn"], "managed")
        self.assertLess(events.index("https"), events.index("vpn"))
        self.assertIn("quangit-vpn.timer", output.getvalue())
        self.assertEqual(result["setupUrl"], "https://lab.example.com/setup")
        self.assertFalse(result["firstAdministratorCreated"])
        self.assertNotIn("INSTALL-STANDALONE:", output.getvalue())
        self.assertNotIn("{", output.getvalue())
        self.assertLess(events.index("consent"), events.index("docker"))
        self.assertIn("https", events)

    def test_offline_installs_vpn_after_local_tls_and_respects_opt_out(self):
        for env, expected in (({}, "managed"), ({"QUANGIT_VPN_ENABLED": "0"}, "disabled")):
            offline = MagicMock()
            with self.subTest(env=env), patch.object(session.os, "geteuid", return_value=0), patch.dict(
                os.environ, env, clear=True
            ), patch.object(session.workflow, "build_workflow"), patch.object(
                session, "authorize_local_lab"
            ), patch.object(session.apply_engine, "apply", return_value={"appBinding": "127.0.0.1:39080"}), patch.object(
                ingress, "install", return_value={}
            ) as https, patch("pusher_host.provision"), patch.object(vpn_host, "current") as current, patch.object(
                vpn_host, "install", return_value="managed"
            ) as install_vpn, patch.object(vpn_host, "run") as run, contextlib.redirect_stdout(io.StringIO()):
                result = session.install(
                    self.statement, self.archive, "lab.example.com", confirm=lambda _: "y", offline=offline
                )
            https.assert_called_once_with("lab.example.com", 39080, SHA, local_tls=offline.tls)
            self.assertEqual(result["vpn"], expected)
            if expected == "disabled":
                current.assert_not_called()
                install_vpn.assert_not_called()
                run.assert_not_called()
            else:
                install_vpn.assert_called_once_with(session.apply_engine.PROJECT)

    def test_vpn_incompatible_image_and_inactive_timer_are_pending_without_secret_output(self):
        for incompatible in (False, True):
            with self.subTest(incompatible=incompatible), patch.dict(
                os.environ, {"QUANGIT_VPN_ENABLED": "1"}, clear=True
            ), patch.object(vpn_host, "current", side_effect=ValueError("private") if incompatible else None), patch.object(
                vpn_host, "install", return_value="managed"
            ) as install_vpn, patch.object(
                vpn_host, "run", side_effect=["", RuntimeError("private")]
            ), contextlib.redirect_stderr(io.StringIO()) as output:
                self.assertEqual(vpn_host.provision(session.apply_engine.PROJECT), "pending")
            if incompatible:
                install_vpn.assert_not_called()
            else:
                install_vpn.assert_called_once()
            self.assertNotIn("private", output.getvalue())
            self.assertIn("quangit-vpn.timer", output.getvalue())

    def test_vpn_timer_reinstall_is_owned_and_reboot_safe(self):
        home = self.root / "vpn"
        units = self.root / "units"
        units.mkdir()
        stat = Path.stat

        def fixture_stat(path, *args, **kwargs):
            info = stat(path, *args, **kwargs)
            if path == home:
                return os.stat_result((*info[:4], 0, *info[5:]))
            return info

        with patch.object(vpn_host, "ROOT", home), patch.object(vpn_host, "UNITS", units), patch.object(
            Path, "stat", fixture_stat
        ), patch.object(vpn_host, "run") as run:
            for _ in range(2):
                self.assertEqual(vpn_host.install("ismd5-standalone"), "managed")
                run.assert_any_call("systemctl", "enable", "--now", "quangit-vpn.timer")
                run.assert_any_call("systemctl", "--no-block", "start", "quangit-vpn.service")
                run.reset_mock()
            with self.assertRaises(ValueError):
                vpn_host.install("other-project")
            run.assert_not_called()
        self.assertEqual((home / "owner").read_text(), "ismd5-standalone")
        self.assertEqual((home / "host.py").read_bytes(), Path(vpn_host.__file__).read_bytes())
        timer = (units / "quangit-vpn.timer").read_text()
        self.assertIn("OnUnitInactiveSec=45s", timer)
        self.assertIn("WantedBy=timers.target", timer)

    def test_no_empty_and_unknown_answer_never_authorize_or_install(self):
        for answer in ("n", "", "yes", "INSTALL-STANDALONE:lab.example.com:" + SHA):
            with self.subTest(answer=answer), patch.object(session.os, "geteuid", return_value=0), patch.dict(
                os.environ, {}, clear=True
            ), patch.object(session.workflow, "build_workflow", return_value={}), patch.object(
                session, "authorize_local_lab"
            ) as authorize, self.assertRaises(
                session.SessionError
            ):
                session.install(self.statement, self.archive, "lab.example.com", confirm=lambda _: answer)
            authorize.assert_not_called()

    def test_existing_docker_is_reused_without_package_commands(self):
        with patch.object(
            session.os_dependencies,
            "build_report",
            return_value={"status": "pass", "docker": {"action": "reuse-existing"}},
        ), patch.object(session, "run", return_value=b"ok") as run, patch.object(
            session.os_provision, "apply"
        ) as apply:
            session.ensure_docker("lab.example.com")
        self.assertEqual([call.args[0][0] for call in run.call_args_list], ["docker", "docker"])
        apply.assert_not_called()

    def test_existing_broken_compose_is_not_silently_replaced(self):
        with patch.object(
            session.os_dependencies,
            "build_report",
            return_value={"status": "pass", "docker": {"action": "manual-compose-plugin-review"}},
        ), patch.object(session, "run") as run, self.assertRaises(session.SessionError):
            session.ensure_docker("lab.example.com")
        run.assert_not_called()

    def test_only_fresh_approved_docker_is_enabled_for_reboot_after_package_validation(self):
        report = {
            "status": "pass",
            "docker": {"action": "install-after-approval"},
            "host": {"packageManager": "dnf", "dockerRepo": "centos", "os": "almalinux", "version": "9"},
        }
        events = []
        with patch.object(session.os_dependencies, "build_report", return_value=report), patch.object(
            session.os_provision, "reject_existing_state"
        ), patch.object(session.os_provision, "installed_package_conflict"), patch.object(
            session.shutil, "which", return_value="/usr/bin/gpg"
        ), patch.object(
            session, "get_https", return_value=b"official signed key"
        ), patch.object(
            session, "run", side_effect=lambda args, **kw: events.append(args) or b"gpg output"
        ), patch.object(
            session.os_provision, "primary_fingerprint", return_value=session.os_provision.RPM_FPR
        ), patch.object(
            session, "docker_package_versions", return_value=("3:29.9.1-1.el9", "1:29.9.1-1.el9")
        ), patch.object(
            session.os_provision, "profile_plan", return_value={"approvalDigest": "fixture"}
        ), patch.object(
            session.os_provision, "apply", side_effect=lambda *a: events.append(["validated-package-apply"])
        ):
            session.ensure_docker("lab.example.com")
        self.assertLess(
            events.index(["validated-package-apply"]),
            events.index(["systemctl", "enable", "--now", "docker"]),
        )

    def test_apt_selects_pinned_stable_docker_ce_from_official_metadata(self):
        data = b"Package: docker-ce\nArchitecture: amd64\nVersion: 5:29.9.1-1~ubuntu.24.04~noble\n\nPackage: docker-ce\nArchitecture: amd64\nVersion: 5:29.9.2-1~ubuntu.24.04~noble\n\nPackage: docker-ce\nArchitecture: amd64\nVersion: 5:30.0.0~rc-1\n"
        report = {"host": {"packageManager": "apt", "dockerRepo": "ubuntu", "codename": "noble"}}
        with patch.object(session, "get_https", return_value=gzip.compress(data)):
            self.assertEqual(session.docker_version(report), "5:29.9.2-1~ubuntu.24.04~noble")

    def test_apt_uses_one_catalog_and_matching_ce_cli_pins(self):
        report = {"host": {"packageManager": "apt", "dockerRepo": "ubuntu", "codename": "noble"}}
        data = b"Package: docker-ce\nArchitecture: amd64\nVersion: 5:29.9.3-1~ubuntu.24.04~noble\n\nPackage: docker-ce-cli\nArchitecture: amd64\nVersion: 5:29.9.3-1~ubuntu.24.04~noble\n"
        with patch.object(session, "get_https", return_value=gzip.compress(data)) as get:
            self.assertEqual(session.docker_package_versions(report), ("5:29.9.3-1~ubuntu.24.04~noble",) * 2)
        get.assert_called_once()

    def test_created_marker_is_private_and_conflicting_marker_is_preserved(self):
        parent = self.root / "etc/ismd5"
        parent.parent.mkdir()
        marker = parent / "standalone-lab.marker"
        with patch.object(
            session.apply_engine, "lab_paths", return_value=(None, None, marker, False)
        ), patch.object(session.apply_engine, "check_lab_marker") as check:
            session.authorize_local_lab()
            self.assertEqual(marker.stat().st_mode & 0o777, 0o600)
            check.assert_called_once_with(marker, False)
            marker.write_text("OTHER_OWNER\n")
            check.side_effect = session.SessionError("wrong marker")
            with self.assertRaises(session.SessionError):
                session.authorize_local_lab()
            self.assertEqual(marker.read_text(), "OTHER_OWNER\n")


class IngressTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="ismd5-ingress-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.configs, self.units, self.renewal = (self.root / name for name in ("conf", "units", "renewal"))
        for folder in (self.configs, self.units, self.renewal):
            folder.mkdir()
        self.original = self.configs / "other.conf"
        self.original.write_bytes(b"existing website must not change")
        self.state = self.root / "state"

    @patch.object(ingress.nginx_update, "ensure")
    def test_only_new_system_nginx_is_enabled_for_reboot(self, njs):
        host = self.root / "host"
        apt = host / "usr/bin/apt-get"
        apt.parent.mkdir(parents=True)
        apt.touch()
        with patch.object(ingress, "Path", side_effect=lambda p: host / str(p).lstrip("/")), patch.object(
            ingress.shutil, "which", return_value=None
        ), patch.object(ingress, "run", return_value=b"") as run:
            ingress.ensure_packages()
        run.assert_any_call(["systemctl", "enable", "--now", "nginx"], timeout=30)
        nginx = host / "usr/sbin/nginx"
        nginx.parent.mkdir(parents=True)
        nginx.touch()
        with patch.object(ingress, "Path", side_effect=lambda p: host / str(p).lstrip("/")), patch.object(
            ingress.shutil, "which", return_value="/usr/bin/certbot"
        ), patch.object(ingress, "run") as run:
            ingress.ensure_packages()
        run.assert_not_called()
        self.assertEqual(njs.call_count, 2)
        njs.assert_called_with(ingress.nginx_update.SYSTEM)

    def test_http_challenge_config_never_exposes_application(self):
        initial = ingress.nginx_config("lab.example.com", 39080, self.root / "acme", tls=False)
        self.assertIn(b"return 503", initial)
        self.assertNotIn(b"proxy_pass", initial)
        final = ingress.nginx_config("lab.example.com", 39080, self.root / "acme", tls=True)
        self.assertIn(b"listen 443 ssl", final)
        self.assertNotIn(b"notifyvn", initial)
        self.assertEqual(final.count(b"proxy_buffering off;"), 1)
        self.assertEqual(final.count(b"proxy_pass_header X-Accel-Buffering;"), 1)
        route = final.split(b"location = /api/core/v1/notifyvn/events {", 1)[1].split(b"}", 1)[0]
        self.assertIn(b"proxy_buffering off;", route)
        self.assertIn(b"proxy_pass_header X-Accel-Buffering;", route)
        self.assertIn(b"proxy_pass http://127.0.0.1:39080;", route)
        self.assertIn(b"proxy_pass http://127.0.0.1:39080", final)

    def test_gateway_html_is_internal_and_keeps_api_and_notifyvn_routes(self):
        final = ingress.nginx_config("lab.example.com", 39080, self.root / "acme", tls=True, static_pages=True)
        self.assertNotIn(b"proxy_intercept_errors on", final)
        for code in (502, 503, 504):
            self.assertEqual(final.count(f"error_page {code} /_error/{code}.html;".encode()), 1)
            self.assertIn(f"try_files /{code}.html ={code};".encode(), final)
        self.assertEqual(final.count(b"internal; root /var/lib/"), 3)
        self.assertNotIn(b"error_page ", final.split(b"location ^~ /api/ {")[1])
        self.assertEqual(final.count(b"proxy_buffering off;"), 1)

    def test_existing_wildcard_sites_keep_their_domains(self):
        for names in ["lab.example.com", "*.example.com", ".example.com", "lab.*"]:
            self.assertTrue(ingress.domain_is_owned("lab.example.com", "server_name " + names + ";"))
        self.assertFalse(
            ingress.domain_is_owned("lab.example.com", "server_name _ localhost other.example.com;")
        )

    def test_ambiguous_regex_vhost_requires_review(self):
        with self.assertRaises(session.SessionError):
            ingress.domain_is_owned("lab.example.com", "server_name ~^.+\\.example\\.com$;")

    def test_conflicting_site_is_never_replaced(self):
        site = self.configs / "ismd5-standalone.conf"
        site.write_bytes(b"other owner")
        with patch.object(ingress.os, "geteuid", return_value=0), patch.object(
            ingress, "ensure_packages"
        ), patch.object(ingress, "context", return_value=("/usr/sbin/nginx", self.configs)), patch.object(
            ingress, "run", return_value=b""
        ), self.assertRaises(
            session.SessionError
        ):
            self.install()
        self.assertEqual(site.read_bytes(), b"other owner")

    def install(self):
        return ingress.install(
            "lab.example.com", 39080, SHA, state=self.state, renewal_dir=self.renewal, units_dir=self.units
        )

    def test_failed_certificate_rolls_back_only_owned_vhost(self):
        self.activation(fail=True)

    def test_https_exact_sha_and_renewal_are_required_for_success(self):
        self.activation(fail=False)

    def activation(self, fail):
        commands = []

        def run(argv, **kwargs):
            commands.append(argv)
            if "certonly" in argv and fail:
                raise session.SessionError("certificate rejected")
            return b""

        owner = self

        class Response:
            status = 200

            def __init__(self, url):
                self.url = url

            def __enter__(self):
                return self

            def __exit__(self, *args):
                pass

            def read(self, limit):
                if self.url.startswith("http:"):
                    return (
                        owner.state / "acme/.well-known/acme-challenge" / self.url.rsplit("/", 1)[-1]
                    ).read_bytes()
                return json.dumps(
                    {
                        "ready": True,
                        "release": {"releaseSha": SHA},
                        "checks": {
                            "mongodb": "up",
                            "migrations": "compatible",
                            "node": "serving",
                            "addons": "ready",
                            "realtime": "up",
                        },
                    }
                ).encode()

        opener = MagicMock()
        opener.open.side_effect = lambda url, **kw: Response(url)
        with patch.object(ingress.os, "geteuid", return_value=0), patch.object(
            ingress, "ensure_packages"
        ), patch.object(ingress, "context", return_value=("/usr/sbin/nginx", self.configs)), patch.object(
            ingress, "run", side_effect=run
        ), patch.object(
            ingress.shutil, "which", return_value="/usr/bin/certbot"
        ), patch.object(
            ingress, "selinux_proxy"
        ), patch.object(
            ingress.urllib.request, "build_opener", return_value=opener
        ):
            if fail:
                with self.assertRaises(session.SessionError):
                    self.install()
                self.assertFalse((self.configs / "ismd5-standalone.conf").exists())
                self.assertTrue((self.state / "private/failure.json").exists())
            else:
                report = self.install()
                self.assertTrue(report["publicExactShaReadiness"])
                self.assertTrue((self.units / "ismd5-standalone-cert-renew.timer").is_file())
                self.assertEqual((self.state / "acme").stat().st_mode & 0o777, 0o755)
                site = self.configs / "ismd5-standalone.conf"
                self.assertIn(b"include " + os.fsencode(self.state / "acme" / real_ip.INCLUDE) + b";", site.read_bytes())
                self.assertIn(b"proxy_set_header X-Forwarded-For $remote_addr;", site.read_bytes())
                with patch.object(ingress.os, "geteuid", return_value=os.getuid()):
                    completed = ingress.completed("lab.example.com", 39080, SHA, state=self.state)
                self.assertTrue(completed["alreadyInstalled"])
                timer = real_ip.SERVICE + ".timer"
                self.assertIn(["systemctl", "enable", "--now", timer], commands)
                self.assertIn(b"OnCalendar=*-*-* 00/6:00:00", (self.units / timer).read_bytes())
                self.assertEqual(
                    (self.state / "private/cloudflare_real_ip.py").read_bytes(),
                    Path(real_ip.__file__).read_bytes(),
                )
        self.assertEqual(self.original.read_bytes(), b"existing website must not change")
        self.assertFalse(
            any("--nginx" in command or "setenforce" in command or "prune" in command for command in commands)
        )


class CloudflareRealIpTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="standalone-real-ip-test-")
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.state = root / "state"
        self.site = root / "ismd5-standalone.conf"
        self.private = self.state / "private"
        self.private.mkdir(parents=True, mode=0o700)
        self.include = self.state / "acme" / real_ip.INCLUDE
        self.include.parent.mkdir()
        self.include.write_bytes(real_ip.EMPTY_CONFIG)
        self.site.write_text("owned vhost\n")
        owner = {"domain": "app.example.com", "commit": SHA, "site": str(self.site)}
        receipt = {
            **owner,
            "status": "ready-https",
            "cloudflareRealIp": {
                "binary": "/usr/sbin/nginx",
                "siteSha256": hashlib.sha256(self.site.read_bytes()).hexdigest(),
            },
        }
        for name, data in (("owner", owner), ("receipt", receipt)):
            ingress.private_new(self.private / (name + ".json"), json.dumps(data).encode())
        self.feed = {"success": True, "result": {"ipv4_cidrs": ["104.16.0.0/13"], "ipv6_cidrs": ["2606:4700::/32"]}}
        sites = patch.dict(real_ip.SITES, {"/usr/sbin/nginx": self.site})
        sites.start()
        self.addCleanup(sites.stop)

    def refresh(self, addresses, reload_nginx):
        answers = [(None, None, None, None, (address, 443)) for address in addresses]
        with patch.object(real_ip, "fetch_networks", return_value=real_ip.parse_feed(json.dumps(self.feed))), patch.object(
            real_ip.socket, "getaddrinfo", return_value=answers
        ), patch.object(real_ip, "nginx", reload_nginx):
            return real_ip.refresh(self.state)

    def test_cloudflare_dns_enables_exact_trust_and_direct_dns_removes_it(self):
        reload_nginx = MagicMock()
        addresses = ("104.17.0.1", "2606:4700::1")
        self.assertEqual(self.refresh(addresses, reload_nginx), "active")
        self.assertIn(b"real_ip_header CF-Connecting-IP;", self.include.read_bytes())
        self.assertIn(b"set_real_ip_from 2606:4700::/32;", self.include.read_bytes())
        self.assertEqual(self.refresh(addresses, reload_nginx), "unchanged")
        self.assertEqual(reload_nginx.call_count, 2)
        self.assertEqual(self.refresh(("104.17.0.1", "1.1.1.1"), reload_nginx), "direct")
        self.assertEqual(self.include.read_bytes(), real_ip.EMPTY_CONFIG)
        self.site.write_text("changed by operator\n")
        with self.assertRaisesRegex(ValueError, "ownership changed"):
            self.refresh(addresses, reload_nginx)
        self.assertEqual(reload_nginx.call_count, 4)

    def test_rejects_unsafe_provider_feed_and_restores_include_on_reload_failure(self):
        unsafe = {"success": True, "result": {**self.feed["result"], "ipv4_cidrs": ["0.0.0.0/0"]}}
        with self.assertRaisesRegex(ValueError, "Unsafe Cloudflare network"):
            real_ip.parse_feed(json.dumps(unsafe))
        reload_nginx = MagicMock(side_effect=[None, subprocess.CalledProcessError(1, "nginx"), None, None])
        with self.assertRaises(subprocess.CalledProcessError):
            self.refresh(("104.17.0.1",), reload_nginx)
        self.assertEqual(self.include.read_bytes(), real_ip.EMPTY_CONFIG)
        self.assertFalse((self.private / "cloudflare-real-ip.applied").exists())


class NginxHostnameHashTest(unittest.TestCase):
    LONG = "qit-almalinux-9-clean-12345678.45-130-164-67.sslip.io"

    def test_long_and_maximum_valid_domains_get_sufficient_owned_buckets(self):
        self.assertIsNone(ingress.nginx_hash_bucket("lab.example.com", "http {}"))
        self.assertIsNone(ingress.nginx_hash_bucket("a" * 42 + ".com", "http {}"))
        self.assertEqual(ingress.nginx_hash_bucket(self.LONG, "http {}"), 128)
        maximum = ".".join(["a" * 63, "b" * 63, "c" * 63, "d" * 57, "com"])
        self.assertEqual(len(maximum), 253)
        self.assertEqual(ingress.nginx_hash_bucket(maximum, "http {}"), 512)

    def test_existing_system_or_aapanel_directive_is_never_duplicated(self):
        for value in (32, 64, 128, 512):
            with self.subTest(value=value):
                effective = "http {server_names_hash_bucket_size " + str(value) + "; server {}}"
                self.assertIsNone(ingress.nginx_hash_bucket(self.LONG, effective))

    def test_comments_and_quoted_values_do_not_own_the_directive(self):
        effective = '# server_names_hash_bucket_size 64;\nset $note "server_names_hash_bucket_size";'
        self.assertEqual(ingress.nginx_hash_bucket(self.LONG, effective), 128)
        self.assertEqual(
            ingress.nginx_hash_bucket(self.LONG, "http {set $note server_names_hash_bucket_size;}"), 128
        )
        self.assertIsNone(
            ingress.nginx_hash_bucket(self.LONG, 'http {"server_names_hash_bucket_size" "512";}')
        )

    def test_initial_and_final_sites_keep_the_same_scoped_setting(self):
        for tls in (False, True):
            value = ingress.nginx_config(self.LONG, 39080, Path("/owned/acme"), tls=tls, hash_bucket=128)
            self.assertEqual(value.count(b"server_names_hash_bucket_size 128;"), 1)
            self.assertLess(value.index(b"server_names_hash_bucket_size"), value.index(b"server {"))
        self.assertNotIn(
            b"server_names_hash_bucket_size",
            ingress.nginx_config("lab.example.com", 39080, Path("/owned/acme"), tls=False),
        )
        for invalid in (True, 128.0, "128", "128; include /other;", 64, 0):
            with self.subTest(value=invalid), self.assertRaises(session.SessionError):
                ingress.nginx_config(self.LONG, 39080, Path("/owned/acme"), tls=False, hash_bucket=invalid)

    def test_operator_owned_small_bucket_has_an_actionable_private_error(self):
        cause = subprocess.CalledProcessError(
            1, ["nginx", "-t"], stderr=(b"could not build server_names_hash; private-upstream-credential")
        )
        error = session.SessionError("Command failed: nginx")
        error.__cause__ = cause
        with patch.object(ingress, "run", side_effect=error), self.assertRaises(
            session.SessionError
        ) as result:
            ingress.nginx_test("/usr/sbin/nginx")
        self.assertIn("increase that operator-owned setting", str(result.exception))
        self.assertNotIn("private-upstream", str(result.exception))

    def test_other_nginx_failures_remain_failures(self):
        error = session.SessionError("Command failed: nginx")
        with patch.object(ingress, "run", side_effect=error), self.assertRaises(
            session.SessionError
        ) as result:
            ingress.nginx_test("/usr/sbin/nginx")
        self.assertIs(result.exception, error)


class SelinuxPolicyTest(unittest.TestCase):

    def test_native_module_basename_and_scoped_allow_rule(self):
        commands = []

        def run(args, **kwargs):
            commands.append(args)
            if args[0] == "getenforce":
                return b"Enforcing"
            if args[0] == "checkmodule":
                source = Path(args[-1])
                declaration = source.read_text().split(";", 1)[0].split()
                self.assertEqual(declaration, ["module", Path(args[-2]).stem, "1.0"])
                policy = source.read_text()
                self.assertIn("allow httpd_t ismd5_standalone_port_t:tcp_socket name_connect;", policy)
                self.assertNotIn("unreserved_port_t", policy)
            return b""

        with patch.object(ingress, "run", side_effect=run), patch.object(
            ingress.shutil, "which", return_value="/usr/bin/tool"
        ):
            ingress.selinux_proxy(39080)
        self.assertEqual(
            [a[0] for a in commands],
            ["getenforce", "semodule", "checkmodule", "semodule_package", "semodule", "semanage"],
        )
        self.assertEqual(
            commands[-1], ["semanage", "port", "-a", "-t", "ismd5_standalone_port_t", "-p", "tcp", "39080"]
        )
        self.assertFalse(any(a[0] in ("setenforce", "setsebool") for a in commands))

    def test_compile_failure_never_installs_policy_or_labels_port(self):
        commands = []

        def run(args, **kwargs):
            commands.append(args)
            if args[0] == "getenforce":
                return b"Enforcing"
            if args[0] == "checkmodule":
                raise session.SessionError("compiler failed")
            return b""

        with patch.object(ingress, "run", side_effect=run), patch.object(
            ingress.shutil, "which", return_value="/usr/bin/tool"
        ), self.assertRaises(session.SessionError):
            ingress.selinux_proxy(39080)
        self.assertNotIn("semanage", [a[0] for a in commands])
        self.assertFalse(any(a[:2] == ["semodule", "-i"] for a in commands))


class ReloadWaitTest(unittest.TestCase):
    def start(self, responses):
        requests = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                status, body = responses[min(len(requests), len(responses) - 1)]
                requests.append(self.path)
                self.send_response(status)
                if status == 302:
                    self.send_header("Location", "/must-not-follow")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=lambda: server.serve_forever(poll_interval=0.01), daemon=True)
        thread.start()

        def close():
            server.shutdown()
            server.server_close()
            thread.join()

        self.addCleanup(close)
        return "http://127.0.0.1:" + str(server.server_port) + "/challenge", requests

    def test_acme_waits_for_new_nginx_worker_then_requires_exact_token(self):
        url, requests = self.start([(404, b"old worker"), (200, b"exact-token")])
        ingress.wait_route(
            urllib.request.build_opener(ingress.NoRedirect()),
            url,
            lambda status, body: status == 200 and body == b"exact-token",
            timeout=2,
        )
        self.assertEqual(requests, ["/challenge", "/challenge"])

    def test_reload_never_accepts_wrong_sha_or_incompatible_migrations(self):
        base = {
            "ready": True,
            "release": {"releaseSha": SHA},
            "checks": {"mongodb": "up", "migrations": "compatible", "node": "serving", "addons": "ready"},
        }
        wrong_sha = {**base, "release": {"releaseSha": "b" * 40}}
        incompatible = {**base, "checks": {**base["checks"], "migrations": "migration_maintenance_required"}}
        url, requests = self.start([(200, json.dumps(v).encode()) for v in (wrong_sha, incompatible, base)])
        ingress.wait_route(
            urllib.request.build_opener(ingress.NoRedirect()),
            url,
            lambda status, body: ingress.accepted(ingress.readiness_summary(status, body, SHA)),
            timeout=2,
        )
        self.assertEqual(len(requests), 3)

    def test_redirect_or_wrong_acme_token_stays_blocked_at_deadline(self):
        for status, body in [(302, b""), (200, b"wrong-token")]:
            url, requests = self.start([(status, body)])
            with self.assertRaises(session.SessionError):
                ingress.wait_route(
                    urllib.request.build_opener(ingress.NoRedirect()),
                    url,
                    lambda code, data: code == 200 and data == b"exact-token",
                    timeout=0.05,
                )
            self.assertEqual(requests, ["/challenge"])


class NjsSetup(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.root = Path(home.name)
        self.target = self.root / "conf" / "selector.mjs"
        self.module = self.root / njs.MODULE
        self.original_trusted = njs.trusted
        for name, value in (("TARGET", self.target), ("trusted", lambda path: path)):
            mock = patch.object(njs, name, value)
            mock.start()
            self.addCleanup(mock.stop)

    @patch.object(njs, "probe")
    @patch.object(njs, "install_deb")
    @patch.object(njs, "run")
    def test_missing_installs_once_then_probes_existing_module(self, run, install, probe):
        with patch.object(njs, "module_for", side_effect=[None, self.module, self.module]), \
                patch.object(njs, "APT", sys.executable):
            self.assertEqual(njs.provision(njs.SYSTEM), "ready")
            before = self.target.stat()
            self.assertEqual(njs.provision(njs.SYSTEM), "ready")
        install.assert_called_once()
        self.assertEqual(probe.call_count, 2)
        self.assertEqual(self.target.stat().st_ino, before.st_ino)
        self.assertEqual(self.target.read_bytes(), njs.SELECTOR.read_bytes())
        self.assertEqual(before.st_mode & 0o777, 0o644)
        self.assertEqual(run.call_count, 4)

    @patch.object(njs, "run")
    @patch.object(njs, "module_for", return_value=None)
    def test_no_foreign_module_on_panel_or_network_in_offline_mode(self, modules, run):
        for binary, online in [(njs.PANEL, True), (njs.SYSTEM, False)]:
            self.assertEqual(njs.provision(binary, online=online), "custom-or-offline")
        self.assertFalse(self.target.exists())
        self.assertEqual(run.call_count, 2)

    @patch.object(njs, "run")
    @patch.object(njs, "module_for", return_value=Path("/module"))
    def test_mismatched_abi_and_unowned_script(self, modules, run):
        with patch.object(njs, "probe", side_effect=njs.SetupError("bad ABI")), self.assertRaises(njs.SetupError):
            njs.provision(njs.SYSTEM)
        self.assertEqual(list(self.target.parent.iterdir()), [])
        self.target.write_text("other")
        with self.assertRaisesRegex(njs.SetupError, "existing selector"):
            njs.provision(njs.SYSTEM)
        self.assertEqual(self.target.read_text(), "other")

    @patch.object(njs, "module_for", return_value=Path("/module"))
    @patch.object(njs, "probe")
    @patch.object(njs, "run")
    def test_restored_vhost_recovers_only_its_missing_selector(self, run, probe, modules):
        def check(args):
            if not self.target.exists():
                cause = subprocess.CalledProcessError(1, args, stderr=f"Cannot find module {self.target}")
                raise njs.SetupError("nginx -t failed") from cause
            self.assertEqual(self.target.read_bytes(), njs.SELECTOR.read_bytes())
        run.side_effect = check
        self.assertEqual(njs.provision(njs.SYSTEM), "ready")
        self.assertEqual(run.call_count, 2)

    @patch.object(njs, "module_for", return_value=Path("/module"))
    @patch.object(njs, "probe")
    @patch.object(njs, "run")
    def test_final_config_error_removes_only_a_new_selector(self, run, probe, modules):
        for previous in [False, True]:
            if previous:
                self.target.write_bytes(njs.SELECTOR.read_bytes())
            run.side_effect = ["", njs.SetupError("bad config")]
            with self.assertRaises(njs.SetupError):
                njs.provision(njs.SYSTEM)
            self.assertEqual(self.target.exists(), previous)

    @patch.object(njs, "module_for", return_value=None)
    @patch.object(njs, "install_deb")
    @patch.object(njs, "run", side_effect=njs.SetupError("bad TLS"))
    def test_unrelated_config_failure_blocks_install(self, run, install, modules):
        with self.assertRaises(njs.SetupError):
            njs.provision(njs.SYSTEM)
        install.assert_not_called()

    def test_reject_symlink(self):
        self.module.symlink_to(njs.SELECTOR)
        with self.assertRaises(njs.SetupError):
            self.original_trusted(self.module)

    @patch.object(njs, "run")
    def test_repository_without_module_does_not_replace_nginx(self, run):
        run.side_effect = [njs.SetupError("no candidate"), "", njs.SetupError("no candidate"), ""]
        self.assertFalse(njs.install_deb(njs.SYSTEM, njs.SELECTOR))
        self.assertFalse(any("-y" in call.args[0] for call in run.call_args_list))

    @patch.object(njs, "run")
    def test_no_nginx_upgrade_or_replacement(self, run):
        run.return_value = "Inst nginx [1] (2 Ubuntu)\nInst libnginx-mod-http-js (1 Ubuntu)"
        with self.assertRaisesRegex(njs.SetupError, "other host software"):
            njs.install_deb(njs.SYSTEM, njs.SELECTOR)
        run.assert_called_once()

    @patch.object(njs, "run")
    def test_preflight_precedes_install_and_candidate_is_pinned(self, run):
        def command(args, cwd=None):
            if "-s" in args:
                return "Inst libnginx-mod-stream (1 Ubuntu)\nInst libnginx-mod-http-js (0.8.2-1 Ubuntu)"
            if "download" in args:
                (Path(cwd) / "module.deb").touch()
            return ""
        run.side_effect = command
        with patch.object(njs, "probe", side_effect=njs.SetupError("bad ABI")), self.assertRaises(njs.SetupError):
            njs.install_deb(njs.SYSTEM, njs.SELECTOR)
        self.assertFalse(any("-y" in call.args[0] for call in run.call_args_list))
        with patch.object(njs, "probe"):
            njs.install_deb(njs.SYSTEM, njs.SELECTOR)
        self.assertEqual(run.call_args.args[0][-1], "libnginx-mod-http-js=0.8.2-1")
        self.assertIn("--no-remove", run.call_args.args[0])

    @patch.object(njs, "run")
    def test_minimal_host_installs_only_missing_libraries_before_probe(self, run):
        def command(args, cwd=None):
            if "-s" in args:
                return "Inst libicu74 (74.2 Ubuntu)\nInst libxml2 (2.9 Ubuntu)\nInst libnginx-mod-http-js (0.8 Ubuntu)"
            if "download" in args:
                (Path(cwd) / "module.deb").touch()
            return ""
        run.side_effect = command
        with patch.object(njs, "probe", side_effect=njs.SetupError("bad ABI")), self.assertRaises(njs.SetupError):
            njs.install_deb(njs.SYSTEM, njs.SELECTOR)
        self.assertEqual(run.call_args.args[0][-2:], ["libicu74=74.2", "libxml2=2.9"])

    @patch.object(njs.os, "geteuid", return_value=1000)
    @patch.object(njs, "run")
    def test_unprivileged_does_not_install(self, run, uid):
        self.assertEqual(njs.ensure(), "requires-root")
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
