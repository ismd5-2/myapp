"""No Docker, systemd, ACME, DNS or production credentials required."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

import repository_fixture  # noqa: F401
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pusher_host as host
import pusher_ingress as ingress

SITE = host.owner("ismd5-standalone", "rt.shop.example.com", False)
OLD = "sha256:" + "1" * 64
NEW = "sha256:" + "2" * 64


class PusherTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.home = self.root / "host"
        self.home.mkdir()
        self.patch(host, "BASE", self.root)
        self.patch(host, "HOME", self.home)
        self.patch(host, "CONFIG", self.root / "preferences")
        self.ops = host.operator_dir(SITE)
        self.ops.mkdir(parents=True)

    def patch(self, target, key, value):
        p = patch.object(target, key, value)
        self.addCleanup(p.stop)
        return p.start()

    def test_hostname_and_opt_out(self):
        self.assertEqual(host.hostname("shop.example.com"), SITE["host"])
        self.assertEqual(host.hostname("localhost"), "rt.localhost")
        with patch.object(host, "settings", return_value={"enabled": False}):
            self.assertIsNone(host.hostname("shop.example.com"))
        with patch.object(host, "settings", return_value={"host": "shop.example.com"}):
            self.assertRaises(ValueError, host.hostname, "shop.example.com")
        self.assertRaises(ValueError, host.owner, "../../", SITE["host"], False)
        self.assertRaises(ValueError, host.valid_host, "x;include abc.example.com")
        self.assertRaises(ValueError, host.valid_host, "a..example.com")

    def test_only_loopback_control_volume_and_verified_image(self):
        spec = host.engine_spec(SITE, OLD)
        svc = spec["services"]["soketi"]
        self.assertEqual(svc["ports"], ["127.0.0.1:26401:6001"])
        self.assertEqual(svc["volumes"], ["control:/run/realtime:ro"])
        self.assertTrue(svc["read_only"])
        self.assertEqual(svc["pull_policy"], "never")
        self.assertFalse({"environment", "secrets", "env_file", "build"} & svc.keys())
        self.assertRaises(ValueError, host.engine_spec, SITE, "image:latest")
        info = {"Image": OLD, "Config": {"Env": ["REALTIME_APPS_HOST=" + SITE["host"], "QRT_MANAGED=1"],
                "Labels": {"pro.quangit.pusher": "1"}}, "Mounts": [
                    {"Destination": "/run/realtime", "Name": SITE["project"] + "_realtime_control", "RW": True},
                    {"Destination": "/run/realtime-ops", "Source": str(self.ops), "RW": False}]}
        with patch.object(host, "docker", side_effect=["a"*64, json.dumps([info])]):
            self.assertEqual(host.current_app(SITE), OLD)
        info["Mounts"][1]["RW"] = True
        with patch.object(host, "docker", side_effect=["a"*64, json.dumps([info])]):
            self.assertRaises(ValueError, host.current_app, SITE)

    def test_stop_resume_upgrade_and_manual_rollback(self):
        self.patch(host, "existing", Mock(return_value=None))
        app = self.patch(host, "current_app", Mock(return_value=OLD))
        switch = self.patch(host, "switch", Mock())
        self.assertEqual(host.operate(SITE, "sync"), "healthy")
        host.operate(SITE, "stop")
        self.assertEqual(host.operate(SITE, "sync"), "stopped")
        self.assertEqual(switch.call_count, 1)
        host.operate(SITE, "start")
        app.return_value = NEW
        host.operate(SITE, "sync")
        host.operate(SITE, "rollback")
        host.operate(SITE, "sync")
        host.operate(SITE, "upgrade")
        self.assertEqual([x.args[1] for x in switch.call_args_list], [OLD, OLD, NEW, OLD, OLD, NEW])
        self.assertRaises(ValueError, host.operate, SITE, "purge")

    def test_only_unpin_the_superseded_digest_tag(self):
        retired = "sha256:" + "3" * 64
        host.save(self.home / "state.json", {"current": OLD, "previous": retired})
        self.patch(host, "existing", Mock(return_value=None))
        self.patch(host, "current_app", Mock(return_value=NEW))
        self.patch(host, "switch", Mock())
        docker = self.patch(host, "docker", Mock(return_value=retired))
        host.operate(SITE, "sync")
        docker.assert_called_with("image", "rm", "quangit-pusher:" + "3" * 64)
        self.assertEqual(json.loads((self.home / "state.json").read_text())["previous"], OLD)

    def test_failed_upgrade_restores_and_limits_retries(self):
        host.save(self.home / "state.json", {"current": OLD})
        self.patch(host, "existing", Mock(return_value=None))
        self.patch(host, "current_app", Mock(return_value=NEW))
        switch = self.patch(host, "switch", Mock(side_effect=[ValueError(), None, None]))
        self.assertRaises(ValueError, host.operate, SITE, "sync")
        host.operate(SITE, "sync")
        self.assertEqual([x.args[1] for x in switch.call_args_list], [NEW, OLD, OLD])

    def test_edited_and_overlapping_nginx_sites_refused(self):
        path = self.root / "site"
        receipt = self.home / "receipt"
        for name in [SITE["host"], "*.example.com"]:
            run = Mock(return_value="server { server_name " + name + "; }")
            self.assertRaises(ValueError, ingress.check_site, "nginx", path, receipt, SITE["host"], run)
        path.write_text("foreign")
        self.assertRaises(ValueError, ingress.check_site, "nginx", path, receipt, SITE["host"], Mock())

    def test_verify_expiration_and_hostname_separately(self):
        for name in ("fullchain.pem", "privkey.pem"):
            (self.root / name).touch()
        run = Mock(side_effect=["Certificate will not expire", "Hostname x does match certificate"])
        self.assertTrue(ingress.certificate(self.root, SITE["host"], 86400, run))
        self.assertEqual(run.call_args_list[0].args[-2:], ("-checkend", "86400"))
        self.assertEqual(run.call_args_list[1].args[-2:], ("-checkhost", SITE["host"]))
        run = Mock(side_effect=["Certificate will not expire", "Hostname x does NOT match certificate"])
        self.assertFalse(ingress.certificate(self.root, SITE["host"], 86400, run))

    def test_invalid_nginx_restores_previous_file(self):
        path = self.root / "site"
        receipt = self.home / "receipt"
        path.write_bytes(b"old")
        receipt.write_text(ingress.digest(b"old"))
        run = Mock(side_effect=subprocess.CalledProcessError(1, "nginx"))
        self.assertRaises(subprocess.CalledProcessError, ingress.publish, "nginx", path, receipt, b"new", run, host.atomic)
        self.assertEqual(path.read_bytes(), b"old")
        self.assertEqual(run.call_count, 1)

    def test_dns_only_creates_missing_record(self):
        opts = {"zoneId": "1"*32, "address": "8.8.8.8", "token": "example-test-token"}
        for records, count in [([], 2), ([{"type": "AAAA"}], 1), ([{"type": "CNAME"}], 1), ([{"type": "TXT"}], 1)]:
            with patch.object(ingress.urllib.request, "build_opener") as client:
                send = client.return_value.open
                send.return_value.__enter__.return_value.read.return_value = json.dumps({"success": True, "result": records})
                ingress.cloudflare(opts, SITE["host"])
                self.assertEqual(send.call_count, count)
                if count == 2:
                    self.assertEqual(send.call_args.args[0].get_method(), "POST")
                    self.assertFalse(json.loads(send.call_args.args[0].data)["proxied"])

    def test_offline_no_dns_or_acme_and_online_retry(self):
        self.patch(ingress, "context", lambda: ("nginx", self.root))
        self.patch(ingress, "check_directory", Mock())
        self.patch(ingress, "SUPPLIED", self.root / "tls")
        self.patch(ingress, "LIVE", self.root / "live")
        self.patch(ingress, "cloudflare", Mock(side_effect=AssertionError))
        publish = self.patch(ingress, "publish", Mock())
        run = Mock(return_value="")
        args = (self.home, self.ops, run, host.atomic)
        self.assertEqual(ingress.ensure({**SITE, "offline": True}, {"cloudflare": {}}, *args), "pending-local-tls")
        publish.assert_not_called()
        self.patch(ingress, "challenge", Mock(return_value=False))
        self.assertEqual(ingress.ensure(SITE, {}, *args), "pending-dns-or-http")
        self.assertNotIn(b"443", publish.call_args.args[3])
        self.assertFalse((self.ops / "ready").exists())
        self.assertEqual({call.args[0] for call in run.call_args_list}, {"nginx"})
        ingress.SUPPLIED.mkdir()
        (ingress.SUPPLIED / "fullchain.pem").write_bytes(b"fixture")
        self.patch(ingress, "certificate", Mock(return_value=True))
        self.patch(ingress, "curl", Mock(side_effect=[ingress.NAME, "wrong", ingress.NAME, ingress.NAME]))
        self.assertEqual(ingress.ensure(SITE, {}, *args), "pending-https")
        self.assertFalse((self.ops / "ready").exists())
        self.assertEqual(ingress.ensure(SITE, {}, *args), "ready")
        self.assertEqual((self.ops / "ready").read_text().strip(), SITE["host"])
        self.assertIn(b"127.0.0.1:26401", publish.call_args.args[3])
