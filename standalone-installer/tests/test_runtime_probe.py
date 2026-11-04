import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("runtime_probe", Path(__file__).resolve().parents[1] / "runtime_probe.py")
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class RuntimeProbeTest(unittest.TestCase):
    def test_readiness_only_emits_known_gate_values(self):
        secret = "private-password-must-never-be-logged"
        body = json.dumps({"ready": False, "checks": {"mongodb": "up", "addons": secret,
                          "node": "serving", "password": secret}, "release": secret, "error": secret})
        result = probe.readiness_summary(503, body)
        self.assertEqual(result, {"http_status": 503, "ready": False,
                                  "checks": {"mongodb": "up", "addons": "unknown", "node": "serving"}})
        self.assertNotIn(secret, json.dumps(result))

    def test_malformed_and_non_boolean_readiness_fail_closed(self):
        for body in ("<html>private</html>", "[]", "null", '{"ready":"true"}', '{"checks":{"node":{}}}'):
            self.assertFalse(probe.readiness_summary(200, body)["ready"])
        self.assertTrue(probe.readiness_summary(200, '{"ready":true}')["ready"])

    def test_logs_emit_event_names_without_fields_or_unknown_messages(self):
        raw = '\n'.join(["raw secret", json.dumps({"message": "server.started", "env": "secret"}),
                         json.dumps({"message": "server.startup_failed", "error": "secret"}),
                         json.dumps({"message": "secret"}), json.dumps({"message": {"secret": True}})])
        self.assertEqual(probe.log_summary(raw), ["server.started", "server.startup_failed"])

    def test_container_health_output_and_arbitrary_values_are_not_emitted(self):
        result = probe.container_summary({"Status": "running", "Env": "secret", "Health": {
            "Status": "unhealthy", "FailingStreak": 5, "Log": [{"Output": "secret"}]}})
        self.assertEqual(result, {"state": "running", "health": "unhealthy", "failing_streak": 5})
        self.assertNotIn("secret", json.dumps(result))


if __name__ == "__main__":
    unittest.main()
