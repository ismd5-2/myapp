"""Exercise real HTTP setup form/API, CSRF and already-completed responses."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ci_first_admin_acceptance as web


class WebSetupTest(unittest.TestCase):
    def setUp(self):
        self.users = 0
        self.requests = []
        self.redirect_first = False
        self.deny_post = False
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                owner.requests.append(self.path)
                if owner.users or owner.redirect_first:
                    self.send_response(302)
                    self.send_header("Location", "/")
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"<form data-setup-form></form>")

            def do_POST(self):
                owner.requests.append(self.path)
                data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                csrf = self.headers.get("X-CSRF-Token")
                valid = (
                    csrf
                    and self.headers.get("Cookie") == "csrf_token=" + csrf
                    and self.headers.get("Origin") == "https://lab.example.com"
                )
                if owner.deny_post or not valid:
                    self.send_response(403)
                    self.end_headers()
                    return
                if owner.users:
                    self.send_response(409)
                    self.end_headers()
                    return
                owner.users += 1
                owner.submitted = data
                self.send_response(201)
                self.end_headers()
                self.wfile.write(json.dumps({"status": True, "data": {"userId": "a" * 24}}).encode())

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.close)
        self.credentials = {"username": "synthetic", "password": "synthetic-test-only"}

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def create(self, **kwargs):
        with patch.object(web.install_session.apply_engine, "ready", return_value=True):
            web.create_admin(self.server.server_port, "lab.example.com", "a" * 40, self.credentials, **kwargs)

    def test_browser_form_then_csrf_post_creates_only_one_admin(self):
        self.create()
        self.assertEqual(self.submitted, self.credentials)
        self.assertEqual(self.requests, ["/setup", "/api/setup"])
        with self.assertRaises(web.SetupAlreadyCompleted):
            self.create(require_form=False)
        self.assertEqual(self.users, 1)

    def test_unexpected_setup_redirect_is_not_a_successful_form_render(self):
        self.redirect_first = True
        with self.assertRaisesRegex(RuntimeError, "FORM_UNAVAILABLE"):
            self.create()
        self.assertEqual(self.requests, ["/setup"])
        self.assertEqual(self.users, 0)

    def test_forbidden_post_is_not_mistaken_for_already_completed_setup(self):
        self.deny_post = True
        with self.assertRaisesRegex(RuntimeError, "REQUEST_FAILED"):
            self.create()
        self.assertEqual(self.users, 0)

    def test_wrong_sha_is_rejected_before_any_http_request(self):
        with patch.object(web.install_session.apply_engine, "ready", return_value=False), self.assertRaises(
            RuntimeError
        ):
            web.create_admin(self.server.server_port, "lab.example.com", "b" * 40, self.credentials)
        self.assertEqual(self.requests, [])

    def test_recovery_branch_can_probe_containers_but_main_is_rejected_before_docker(self):
        with patch.object(web.db, "guarded_config"), patch.object(
            sys, "argv", ["ci_first_admin_acceptance.py", "/synthetic/compose.json"]
        ), patch.object(web.subprocess, "run", side_effect=RuntimeError("synthetic-container-probe")) as run:
            with patch.dict(
                os.environ,
                {"GITHUB_REF": "refs/heads/feat/standalone-recovery-checkpoint", "SOURCE_SHA": "a" * 40},
            ):
                with self.assertRaisesRegex(RuntimeError, "synthetic-container-probe"):
                    web.main()
                run.assert_called_once()
            run.reset_mock()
            with patch.dict(os.environ, {"GITHUB_REF": "refs/heads/main"}):
                with self.assertRaisesRegex(RuntimeError, "WRONG_SOURCE_BRANCH"):
                    web.main()
                run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
