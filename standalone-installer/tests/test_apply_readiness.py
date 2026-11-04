"""Exercise actual loopback HTTP; status 200 alone must never accept an install."""
import json
import socket
import struct
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import apply_engine


class ApplyReadinessTest(unittest.TestCase):
    def setUp(self):
        self.sha = "a" * 40
        self.body = {"ready": True, "release": {"releaseSha": self.sha}, "checks": {
            "mongodb": "up", "migrations": "compatible", "node": "serving", "addons": "ready", "realtime": "up"}}
        self.redirect = False
        self.transport = None
        self.paths = []
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                owner.paths.append(self.path)
                if owner.transport:
                    if owner.transport == "reset":
                        self.connection.setsockopt(
                            socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                    elif owner.transport == "invalid-http":
                        self.connection.sendall(b"invalid HTTP status\r\n\r\n")
                    self.close_connection = True
                    self.connection.close()
                    return
                self.send_response(302 if owner.redirect else 200)
                if owner.redirect:
                    self.send_header("Location", "/should-not-follow")
                self.end_headers()
                self.wfile.write(json.dumps(owner.body).encode())

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.close)

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def ready(self):
        return apply_engine.ready(self.server.server_port, self.sha)

    def test_exact_sha_and_all_readiness_checks_pass(self):
        self.assertTrue(self.ready())

    def test_http_200_wrong_or_missing_sha_rejected(self):
        for release in ({"releaseSha": "b" * 40}, {}, None):
            self.body["release"] = release
            self.assertFalse(self.ready())

    def test_http_200_unready_or_invalid_json_shape_rejected(self):
        self.body["ready"] = False
        self.assertFalse(self.ready())
        self.body = "HTML/login placeholder"
        self.assertFalse(self.ready())

    def test_migration_and_other_subsystem_failures_rejected(self):
        for key, value in [("migrations", "migration_maintenance_required"), ("mongodb", "down"),
                           ("addons", "not_initialized"), ("node", "draining"), ("realtime", "down")]:
            previous = self.body["checks"][key]
            self.body["checks"][key] = value
            self.assertFalse(self.ready(), key)
            self.body["checks"][key] = previous

    def test_redirect_not_followed(self):
        self.redirect = True
        self.assertFalse(self.ready())
        self.assertEqual(self.paths, ["/api/system/ready"])

    def test_restart_connection_reset_is_unready_then_exact_sha_can_recover(self):
        self.transport = "reset"
        self.assertFalse(self.ready())
        self.transport = None
        self.assertTrue(self.ready())

    def test_closed_or_invalid_http_connection_never_passes_readiness(self):
        for transport in ("closed", "invalid-http"):
            self.transport = transport
            self.assertFalse(self.ready(), transport)


if __name__ == "__main__":
    unittest.main()
