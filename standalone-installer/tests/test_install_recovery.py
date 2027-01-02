"""Real generated private configs; no Docker, host services or data are changed."""

import copy
from contextlib import ExitStack, contextmanager, redirect_stdout
import io
from datetime import datetime, timezone
import json
import os
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import apply_engine
import deploy_engine
import install_recovery as recovery
import https_ingress
from install_session import SessionError


class RecoveryTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.parent = Path(self.temp.name)
        self.root = self.parent / "installation"
        self.domain = "app.example.com"
        self.sha = "a" * 40
        images = {
            "app": "ghcr.io/example-dev/ismd5-standalone@sha256:" + "1" * 64,
            "mongodb": "docker.io/library/mongo@sha256:" + "2" * 64,
            "redis": "docker.io/library/redis@sha256:" + "3" * 64,
        }
        self.manifest = {"version": "1.71.1", "commit": self.sha, "registryImages": images}
        self.statement = copy.deepcopy(self.manifest)
        report = {
            "domain": self.domain,
            "host": {
                "os": "ubuntu",
                "version": "24.04",
                "arch": "x86_64",
                "aaPanel": False,
                "nginx": "system",
                "appPort": "39080",
            },
        }
        self.preview = deploy_engine.make_plan(self.manifest, report)
        self.plan = deploy_engine.make_plan(self.manifest, report, static_pages=True)
        deploy_engine.prepare(self.plan, self.root)
        self.owner = {
            "schemaVersion": 1,
            "owner": "ismd5-standalone-installer",
            "project": "ismd5-standalone",
            "commit": self.sha,
            "installId": "b" * 32,
        }
        self.write("owner.json", self.owner)
        apply_engine.journal(
            self.root, state="prepared", step="files", install_id=self.owner["installId"], plan=self.plan
        )

    def write(self, name, data):
        p = self.root / name
        p.write_text(json.dumps(data))
        p.chmod(0o600)

    def validate(self, domain=None, statement=None, manifest=None, docker=None):
        with patch.object(apply_engine, "docker", side_effect=docker or (lambda *_a, **_k: "")):
            return recovery.validate(
                self.root, domain or self.domain, statement or self.statement, manifest or self.manifest
            )

    def test_generated_install_is_reused_without_changing_a_single_byte(self):
        before = {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        owner, plan = self.validate()
        self.assertEqual(owner, self.owner)
        self.assertEqual(plan, self.plan)
        self.assertEqual(
            before,
            {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob("*") if p.is_file()},
        )

    def test_fresh_install_shares_only_the_gateway_directory_and_keeps_legacy_plans_stable(self):
        app = deploy_engine.build_compose(self.plan)["services"]["app"]
        bind = "/var/lib/" + self.plan["project"] + "-error-pages"
        self.assertIn(bind + ":/app/nginx-error-pages:rw,z", app["volumes"])
        self.assertEqual(app["environment"]["ERROR_PAGES_STATIC_DIR"], "/app/nginx-error-pages")
        previous = copy.deepcopy(self.plan)
        del previous["staticErrorPages"]
        self.assertEqual(self.preview, previous)
        self.assertNotIn("nginx-error-pages", json.dumps(deploy_engine.build_compose(previous)))
        with patch.dict(os.environ, ISMD5_INSTALLER_TESTING="1"):
            install = self.parent / "srv" / self.plan["project"]
            folder = self.parent / bind.lstrip("/")
            apply_engine.prepare_error_pages(install, self.plan)
            self.assertEqual(folder.stat().st_mode & 0o777, 0o775)
            page = folder / "502.html"
            page.write_text("existing")
            with self.assertRaises(apply_engine.ApplyError):
                apply_engine.prepare_error_pages(install, self.plan)
            apply_engine.prepare_error_pages(install, self.plan, resume=True)
            self.assertEqual(page.read_text(), "existing")
            folder.rename(folder.with_name("saved"))
            folder.symlink_to(self.root, target_is_directory=True)
            with self.assertRaises(apply_engine.ApplyError):
                apply_engine.prepare_error_pages(install, self.plan, resume=True)

    def test_wrong_domain_commit_and_install_identity_are_rejected(self):
        with self.assertRaises(SessionError):
            self.validate(domain="other.example.com")
        altered = copy.deepcopy(self.statement)
        altered["commit"] = "c" * 40
        with self.assertRaises(SessionError):
            self.validate(statement=altered)
        self.owner["installId"] = "d" * 32
        self.write("owner.json", self.owner)
        with self.assertRaises(SessionError):
            self.validate()

    def test_changed_image_and_compose_are_rejected_before_docker(self):
        altered = copy.deepcopy(self.manifest)
        altered["registryImages"]["app"] = altered["registryImages"]["app"][:-1] + "f"
        with self.assertRaises(SessionError):
            self.validate(manifest=altered)
        config = json.loads((self.root / "compose.json").read_text())
        config["services"]["mongodb"]["ports"] = ["27017:27017"]
        self.write("compose.json", config)
        with self.assertRaises(apply_engine.ApplyError):
            self.validate()

    def test_changed_secrets_are_not_silently_regenerated(self):
        p = self.root / "secrets/mongo-app-password"
        p.write_text("wrong-secret")
        with self.assertRaises(apply_engine.ApplyError):
            self.validate()
        self.assertEqual(p.read_text(), "wrong-secret")

    def test_symlinks_and_public_metadata_permissions_are_rejected(self):
        p = self.root / "owner.json"
        p.chmod(0o644)
        with self.assertRaises(SessionError):
            self.validate()
        p.chmod(0o600)
        target = self.parent / "foreign-secret"
        target.write_text("must not read or alter")
        secret = self.root / "secrets/app.env"
        secret.unlink()
        secret.symlink_to(target)
        with self.assertRaises(SessionError):
            self.validate()
        self.assertEqual(target.read_text(), "must not read or alter")

    def test_foreign_project_volume_is_never_adopted(self):
        def docker(args, **kwargs):
            if args[:2] == ["volume", "ls"]:
                return "ismd5-standalone_mongo_data"
            if args[:2] == ["volume", "inspect"]:
                return json.dumps([{"Labels": {"com.docker.compose.project": "foreign"}}])
            return ""

        with self.assertRaises(SessionError):
            self.validate(docker=docker)

    def test_unknown_prefixed_volume_is_rejected(self):
        with self.assertRaises(SessionError):
            self.validate(
                docker=lambda args, **kw: "ismd5-standalone_foreign" if args[:2] == ["volume", "ls"] else ""
            )

    @contextmanager
    def controller(self, *, blockers=None, ready=True):
        report = {
            "mode": "docker",
            "domain": self.domain,
            "changesApplied": False,
            "existingInstallation": True,
            "fleetResourcesDetected": False,
            "blockers": (
                blockers
                if blockers is not None
                else [
                    "Existing Application installation or managed resources detected: migration is separate"
                ]
            ),
        }
        with ExitStack() as stack:
            stack.enter_context(patch.object(recovery.os, "geteuid", return_value=0))
            stack.enter_context(
                patch.object(
                    apply_engine,
                    "lab_paths",
                    return_value=(self.root, self.parent / "resume.lock", self.parent / "marker", False),
                )
            )
            marker = stack.enter_context(patch.object(apply_engine, "check_lab_marker"))
            # These controller fixtures emulate a root-owned host; permission
            # validation is exercised separately with the real fixture UID.
            stack.enter_context(
                patch.object(
                    recovery,
                    "identity",
                    side_effect=lambda *_: (
                        self.owner,
                        json.loads((self.root / "state.json").read_text()),
                        self.plan,
                    ),
                )
            )
            stack.enter_context(patch.object(recovery, "validate", return_value=(self.owner, self.plan)))
            preflight = stack.enter_context(
                patch.object(
                    recovery.subprocess,
                    "run",
                    return_value=subprocess.CompletedProcess([], 3, json.dumps(report), ""),
                )
            )
            stack.enter_context(patch.object(https_ingress, "STATE", self.parent / "absent-ingress"))
            stack.enter_context(patch.object(https_ingress, "completed", return_value=None))
            stack.enter_context(patch.object(apply_engine, "ready", return_value=ready))
            pages = stack.enter_context(patch.object(apply_engine, "prepare_error_pages"))
            compose = stack.enter_context(patch.object(apply_engine, "compose"))
            ingress = stack.enter_context(
                patch.object(https_ingress, "install", return_value={"status": "ready-https"})
            )
            stack.enter_context(redirect_stdout(io.StringIO()))
            vpn = stack.enter_context(patch("vpn_host.provision", return_value="managed"))
            yield SimpleNamespace(preflight=preflight, compose=compose, ingress=ingress, marker=marker, vpn=vpn, pages=pages)

    def test_https_resume_does_not_restart_healthy_databases_or_regenerate_secrets(self):
        before = (self.root / "secrets/app.env").read_bytes()
        with self.controller() as calls:
            result = recovery.resume(self.statement, self.manifest, self.domain, confirm=lambda _: "y")
            calls.compose.assert_not_called()
            calls.marker.assert_called_once_with(self.parent / "marker", False)
            calls.ingress.assert_called_once_with(
                self.domain, 39080, self.sha, state=self.parent / "absent-ingress", recover=True, static_pages=True
            )
            self.assertEqual(
                calls.preflight.call_args.kwargs["env"]["DOCKER_HOST"], "unix:///var/run/docker.sock"
            )
        self.assertEqual(result["commit"], self.sha)
        calls.vpn.assert_called_once_with(self.plan["project"])
        self.assertEqual(result["vpn"], "managed")
        self.assertTrue(result["volumesRetained"])
        self.assertEqual(before, (self.root / "secrets/app.env").read_bytes())

    def test_resume_cancellation_precedes_service_commands(self):
        with self.controller() as calls, self.assertRaises(SessionError):
            recovery.resume(self.statement, self.manifest, self.domain, confirm=lambda _: "n")
        calls.preflight.assert_not_called()
        calls.compose.assert_not_called()
        calls.ingress.assert_not_called()
        calls.vpn.assert_not_called()

    def test_recovered_health_is_durable_before_https_failure_and_missing_volume_retry(self):
        apply_engine.journal(
            self.root,
            state="failed",
            step="manual-recovery-required",
            install_id=self.owner["installId"],
            plan=self.plan,
        )
        with self.controller() as calls:

            def fail_https(*args, **kwargs):
                self.assertEqual(json.loads((self.root / "state.json").read_text())["state"], "ready-local")
                raise SessionError("HTTPS interrupted")

            calls.ingress.side_effect = fail_https
            with self.assertRaisesRegex(SessionError, "HTTPS interrupted"):
                recovery.resume(self.statement, self.manifest, self.domain, confirm=lambda _: "y")
            calls.vpn.assert_not_called()
            calls.compose.assert_not_called()
        self.assertEqual(json.loads((self.root / "state.json").read_text())["state"], "ready-local")
        with self.assertRaisesRegex(SessionError, "data volume is missing"):
            self.validate()

    def test_recovery_does_not_rewrite_existing_healthy_checkpoint(self):
        apply_engine.journal(
            self.root,
            state="ready-local",
            step="health",
            install_id=self.owner["installId"],
            plan=self.plan,
        )
        checkpoint = self.root / "state.json"
        before = (checkpoint.read_bytes(), checkpoint.stat().st_mtime_ns)
        with self.controller():
            recovery.resume(self.statement, self.manifest, self.domain, confirm=lambda _: "y")
        self.assertEqual(before, (checkpoint.read_bytes(), checkpoint.stat().st_mtime_ns))

    def test_new_healthy_checkpoint_requires_all_data_volumes(self):
        with patch.object(apply_engine, "docker", return_value=""), self.assertRaisesRegex(
            SessionError, "data volume is missing"
        ):
            recovery.record_recovered_health(
                self.root, self.domain, self.owner, self.plan, self.statement, self.manifest
            )
        self.assertEqual(json.loads((self.root / "state.json").read_text())["state"], "ready-local")

    def test_completed_recovery_also_promotes_an_earlier_checkpoint(self):
        with self.controller() as calls, patch.object(
            https_ingress, "completed", return_value={"status": "ready-https"}
        ):
            result = recovery.resume(self.statement, self.manifest, self.domain, confirm=lambda _: "y")
            calls.preflight.assert_not_called()
            calls.compose.assert_not_called()
            calls.ingress.assert_not_called()
        calls.vpn.assert_called_once_with(self.plan["project"])
        self.assertEqual(result["vpn"], "managed")
        self.assertTrue(result["alreadyInstalled"])
        self.assertEqual(json.loads((self.root / "state.json").read_text())["state"], "ready-local")

    def test_stopped_app_recovery_records_health_only_after_compatible_readiness(self):
        with self.controller() as calls, patch.object(
            apply_engine, "ready", side_effect=[False, False, True]
        ):
            result = recovery.resume(self.statement, self.manifest, self.domain, confirm=lambda _: "y")
            calls.pages.assert_called_once_with(self.root, self.plan, resume=True)
            calls.compose.assert_called_once()
            calls.ingress.assert_called_once()
        self.assertTrue(result["resumed"])
        self.assertEqual(json.loads((self.root / "state.json").read_text())["state"], "ready-local")

    def test_retired_mirror_recovery_never_pulls(self):
        with self.controller() as calls, patch.object(
            apply_engine, "ready", side_effect=[False, False, True]
        ), patch.object(recovery, "VPS_MIRRORS", ("ghcr.io",)):
            recovery.resume(self.statement, self.manifest, self.domain, confirm=lambda _: "y")
            command = calls.compose.call_args.args[1]
            self.assertEqual(command[command.index("--pull") + 1], "never")

    def test_resume_keeps_foreign_host_blockers_and_readiness_gates(self):
        for kwargs in ({"blockers": ["foreign Fleet or site"]}, {"ready": False}):
            with self.subTest(kwargs=kwargs), self.controller(**kwargs) as calls, self.assertRaises(
                SessionError
            ):
                recovery.resume(self.statement, self.manifest, self.domain, confirm=lambda _: "y")
            calls.ingress.assert_not_called()

    def test_missing_installed_volume_is_not_replaced_with_an_empty_database(self):
        apply_engine.journal(
            self.root, state="ready-local", step="health", install_id=self.owner["installId"], plan=self.plan
        )
        with self.assertRaisesRegex(SessionError, "volume is missing"):
            self.validate()

    def test_ready_local_original_volumes_pass_but_recreated_volume_is_rejected(self):
        apply_engine.journal(
            self.root, state="ready-local", step="health", install_id=self.owner["installId"], plan=self.plan
        )
        keys = list(deploy_engine.build_compose(self.plan)["volumes"])
        created = datetime.fromtimestamp((self.root / "state.json").stat().st_mtime, timezone.utc).isoformat()

        def docker(args, **kwargs):
            if args[:2] == ["volume", "ls"]:
                return "\n".join("ismd5-standalone_" + key for key in keys)
            if args[:2] == ["volume", "inspect"]:
                key = args[2].removeprefix("ismd5-standalone_")
                return json.dumps(
                    [
                        {
                            "CreatedAt": created,
                            "Labels": {
                                "com.docker.compose.project": "ismd5-standalone",
                                "com.docker.compose.volume": key,
                            },
                        }
                    ]
                )
            return ""

        self.validate(docker=docker)
        created = "2099-01-01T00:00:00+00:00"
        with self.assertRaisesRegex(SessionError, "replaced"):
            self.validate(docker=docker)

    def failed_https(self):
        state = self.parent / "https-state"
        state.mkdir(mode=0o755)
        private = state / "private"
        private.mkdir(mode=0o700)
        site = self.parent / "site.conf"
        renewal = self.parent / "renewal.conf"
        units = self.parent / "units"
        units.mkdir()
        for name, value in {
            "owner.json": {"domain": self.domain, "commit": self.sha, "site": str(site)},
            "failure.json": {"status": "manual-recovery-required", "volumesRetained": True},
        }.items():
            p = private / name
            p.write_text(json.dumps(value))
            p.chmod(0o600)
        return state, site, renewal, units

    def test_failed_https_checkpoint_is_archived_without_touching_app_or_secrets(self):
        state, site, renewal, units = self.failed_https()
        before = (self.root / "secrets/app.env").read_bytes()
        with patch.object(
            https_ingress, "context", return_value=("/usr/sbin/nginx", self.parent)
        ), patch.object(https_ingress.shutil, "which", return_value="/usr/bin/certbot"):
            for _ in range(2):
                self.assertFalse(
                    https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
                )
        self.assertTrue(state.exists())
        self.assertTrue((state / "private/failure.json").exists())
        archived = list((state / "private/attempts").iterdir())
        self.assertEqual(len(archived), 2)
        self.assertTrue(all((p / "failure.json").exists() for p in archived))
        self.assertEqual(before, (self.root / "secrets/app.env").read_bytes())

    def completed_https(self):
        state = self.parent / "completed-state"
        private = state / "private"
        private.mkdir(mode=0o700, parents=True)
        site = self.parent / "ismd5-standalone.conf"
        metadata = {
            "owner.json": {"domain": self.domain, "commit": self.sha, "site": str(site)},
            "receipt.json": {"domain": self.domain, "commit": self.sha, "status": "ready-https"},
        }
        for name, value in metadata.items():
            path = private / name
            path.write_text(json.dumps(value))
            path.chmod(0o600)
        return state, site

    def test_completed_current_and_legacy_sites_use_only_supported_buckets_without_rewrites(self):
        state, site = self.completed_https()
        for bucket in (None, 128, 256, 512):
            for legacy in (False, True):
                data = https_ingress.nginx_config(
                    self.domain, 39080, state / "acme", tls=True, hash_bucket=bucket, notifyvn=not legacy
                )
                if legacy:
                    data = data.replace(b"Owned by Application Standalone.", b"Owned by ISMD5 Standalone.")
                site.write_bytes(data)
                site.chmod(0o644)
                before = site.stat().st_mtime_ns
                with self.subTest(bucket=bucket, legacy=legacy), patch.object(
                    https_ingress, "context", return_value=("/usr/sbin/nginx", self.parent)
                ), patch.object(https_ingress, "nginx_test") as test, patch.object(
                    https_ingress, "wait_route"
                ) as ready:
                    result = https_ingress.completed(self.domain, 39080, self.sha, state=state)
                self.assertTrue(result["alreadyInstalled"])
                test.assert_called_once()
                ready.assert_called_once()
                self.assertEqual(site.read_bytes(), data)
                self.assertEqual(site.stat().st_mtime_ns, before)

    def test_completed_site_with_foreign_edits_is_refused_before_nginx_or_http(self):
        state, site = self.completed_https()
        site.write_bytes(b"foreign site")
        site.chmod(0o644)
        with patch.object(
            https_ingress, "context", return_value=("/usr/sbin/nginx", self.parent)
        ), patch.object(https_ingress, "nginx_test") as test, patch.object(
            https_ingress, "wait_route"
        ) as ready, self.assertRaises(
            SessionError
        ):
            https_ingress.completed(self.domain, 39080, self.sha, state=state)
        test.assert_not_called()
        ready.assert_not_called()
        self.assertEqual(site.read_bytes(), b"foreign site")

    def test_https_wrong_owner_and_conflicting_site_block_before_archiving(self):
        state, site, renewal, units = self.failed_https()
        with self.assertRaises(SessionError):
            https_ingress.retry_failed_ingress(state, "foreign.example.com", self.sha, site, renewal, units)
        self.assertTrue(state.exists())
        site.write_text("foreign change")
        with self.assertRaises(SessionError):
            https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
        self.assertEqual(site.read_text(), "foreign change")
        self.assertTrue(state.exists())

    def test_foreign_certificate_is_never_adopted_by_a_matching_name(self):
        state, site, renewal, units = self.failed_https()
        renewal.write_text("authenticator = nginx\n")
        with self.assertRaises(SessionError):
            https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
        self.assertTrue(state.exists())
        self.assertEqual(renewal.read_text(), "authenticator = nginx\n")

    def certificate(self, state, *, hostname=None):
        ssl = self.parent / "letsencrypt"
        archive = ssl / "archive/ismd5-standalone"
        live = ssl / "live/ismd5-standalone"
        renewal = ssl / "renewal/ismd5-standalone.conf"
        archive.mkdir(parents=True)
        live.mkdir(parents=True)
        renewal.parent.mkdir()
        hostname = hostname or self.domain
        subprocess.run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "ed25519",
                "-nodes",
                "-days",
                "1",
                "-keyout",
                str(archive / "privkey1.pem"),
                "-out",
                str(archive / "cert1.pem"),
                "-subj",
                "/CN=" + hostname,
                "-addext",
                "subjectAltName=DNS:" + hostname,
            ],
            capture_output=True,
            check=True,
        )
        for key in ("chain", "fullchain"):
            (archive / (key + "1.pem")).write_bytes((archive / "cert1.pem").read_bytes())
        for key in ("cert", "privkey", "chain", "fullchain"):
            (live / (key + ".pem")).symlink_to(archive / (key + "1.pem"))
        config = "archive_dir = " + str(archive) + "\n"
        config += "".join(
            key + " = " + str(live / (key + ".pem")) + "\n"
            for key in ("cert", "privkey", "chain", "fullchain")
        )
        config += "[renewalparams]\nauthenticator = webroot\n[[webroot_map]]\n"
        config += self.domain + " = " + str(state / "acme") + "\n"
        renewal.write_text(config)
        return renewal, archive / "privkey1.pem"

    def test_existing_owned_certbot_lineage_is_reused_without_key_changes(self):
        state, site, _, units = self.failed_https()
        renewal, key = self.certificate(state)
        before = (key.stat().st_mtime_ns, key.stat().st_size)
        with patch.object(
            https_ingress, "context", return_value=("/usr/sbin/nginx", self.parent)
        ), patch.object(https_ingress.shutil, "which", return_value="/usr/bin/certbot"):
            self.assertTrue(
                https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
            )
        self.assertEqual(before, (key.stat().st_mtime_ns, key.stat().st_size))

    def test_wrong_certificate_hostname_and_foreign_lineage_paths_are_rejected(self):
        state, site, _, units = self.failed_https()
        renewal, key = self.certificate(state, hostname="foreign.example.com")
        with self.assertRaises(SessionError):
            https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
        self.assertFalse((state / "private/attempts").exists())
        renewal.write_text(renewal.read_text().replace("privkey = ", "privkey = /foreign/"))
        with self.assertRaises(SessionError):
            https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
        self.assertTrue(key.exists())

    def test_only_exact_owned_partial_renewal_units_are_retired_for_retry(self):
        state, site, renewal, units = self.failed_https()
        hook = state / "private/renew-hook.sh"
        hook.write_text("#!/bin/sh\nset -eu\n/usr/sbin/nginx -t\n/usr/sbin/nginx -s reload\n")
        hook.chmod(0o700)
        expected = https_ingress.renewal_units("/usr/sbin/nginx", "/usr/bin/certbot", hook)
        originals = {}
        for suffix, data in expected.items():
            p = units / ("ismd5-standalone-cert-renew." + suffix)
            p.write_text(data.replace("Application", "ISMD5"))
            originals[p.name] = p.read_bytes()
        foreign = units / "unrelated.service"
        foreign.write_bytes(b"foreign unit must remain")
        with patch.object(
            https_ingress, "context", return_value=("/usr/sbin/nginx", self.parent)
        ), patch.object(https_ingress.shutil, "which", return_value="/usr/bin/certbot"), patch.object(
            https_ingress, "run", return_value=b""
        ) as run:
            https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
        history = next((state / "private/attempts").iterdir())
        for name, data in originals.items():
            self.assertFalse((units / name).exists())
            self.assertEqual((history / name).read_bytes(), data)
        self.assertEqual(
            (history / "renew-hook.sh").read_bytes(),
            b"#!/bin/sh\nset -eu\n/usr/sbin/nginx -t\n/usr/sbin/nginx -s reload\n",
        )
        self.assertEqual(foreign.read_bytes(), b"foreign unit must remain")
        run.assert_any_call(
            ["systemctl", "disable", "--now", "ismd5-standalone-cert-renew.timer"], timeout=30
        )

    def test_modified_partial_unit_is_not_disabled_or_removed(self):
        state, site, renewal, units = self.failed_https()
        unit = units / "ismd5-standalone-cert-renew.service"
        unit.write_text("[Service]\nExecStart=/foreign-command\n")
        with patch.object(
            https_ingress, "context", return_value=("/usr/sbin/nginx", self.parent)
        ), patch.object(https_ingress.shutil, "which", return_value="/usr/bin/certbot"), patch.object(
            https_ingress, "run"
        ) as run, self.assertRaises(
            SessionError
        ):
            https_ingress.retry_failed_ingress(state, self.domain, self.sha, site, renewal, units)
        run.assert_not_called()
        self.assertEqual(unit.read_text(), "[Service]\nExecStart=/foreign-command\n")
        self.assertFalse((state / "private/attempts").exists())

    def policy_retry(self, *, package_changed=False, mapping="39080", priority="400"):
        commands = []

        def compile_policy(base, policy):
            self.assertNotIn(b"unreserved_port_t", policy)
            p = base / "ismd5_standalone.pp"
            p.write_bytes(b"compiled-scoped-policy")
            return p

        def run(args, **kwargs):
            commands.append(args)
            if args == ["getenforce"]:
                return b"Enforcing"
            if args == ["semodule", "-l"]:
                return b"ismd5_standalone\n"
            if args == ["semodule", "-lfull"]:
                return (priority + " ismd5_standalone pp\n").encode()
            if args[:2] == ["semodule", "--hll"]:
                (kwargs["cwd"] / "ismd5_standalone.pp").write_bytes(
                    b"foreign-policy" if package_changed else b"compiled-scoped-policy"
                )
            if args == ["semanage", "port", "-l"]:
                return ("ismd5_standalone_port_t tcp " + mapping + "\n").encode()
            return b""

        with patch.object(https_ingress.shutil, "which", return_value="/trusted/tool"), patch.object(
            https_ingress, "compile_selinux_policy", side_effect=compile_policy
        ), patch.object(https_ingress, "run", side_effect=run):
            https_ingress.selinux_proxy(39080)
        return commands

    def test_identical_installed_selinux_package_and_single_port_are_reused(self):
        commands = self.policy_retry()
        self.assertFalse(any(args[:2] == ["semodule", "-i"] for args in commands))
        self.assertFalse(
            any(args[:3] in (["semanage", "port", "-m"], ["semanage", "port", "-a"]) for args in commands)
        )

    def test_foreign_selinux_bytes_broad_mapping_and_shadow_priority_are_rejected(self):
        for kwargs in ({"package_changed": True}, {"mapping": "39080, 39081"}, {"priority": "500"}):
            with self.subTest(kwargs=kwargs), self.assertRaises(SessionError):
                self.policy_retry(**kwargs)


if __name__ == "__main__":
    unittest.main()
