#!/usr/bin/env python3
"""EP1 VPS2-only real-Nginx smoke test; no production reloads."""
import http.server
import json
import os
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONFIG = ROOT / "ops/error-pages/nginx-smoke.conf"
PAGES = ROOT / "deploy/error-pages"
PORT = 18752
SLOW_PORT = 18753
NAME = "quangit-ep1-nginx-smoke-" + str(os.getpid())


class SlowHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        time.sleep(3)
        try:
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"late")
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, *_):
        pass


def request(path, method="GET"):
    req = urllib.request.Request("http://127.0.0.1:" + str(PORT) + path, method=method)
    try:
        response = urllib.request.urlopen(req, timeout=8)
    except urllib.error.HTTPError as exc:
        response = exc
    return response.status, response.headers, response.read().decode("utf8", errors="replace")


def main():
    upstream = http.server.ThreadingHTTPServer(("127.0.0.1", SLOW_PORT), SlowHandler)
    threading.Thread(target=upstream.serve_forever, daemon=True).start()
    cmd = [
        "docker", "run", "--rm", "-d", "--name", NAME, "--network", "host",
        "--mount", "type=bind,src=" + str(CONFIG) + ",dst=/etc/nginx/ep1.conf,readonly",
        "--mount", "type=bind,src=" + str(PAGES) + ",dst=/usr/share/nginx/html/error-pages,readonly",
        "nginx:stable-alpine", "nginx", "-c", "/etc/nginx/ep1.conf", "-g", "daemon off;"
    ]
    try:
        subprocess.run(cmd, check=True, capture_output=True, text=True)
        subprocess.run(["docker", "exec", NAME, "nginx", "-c", "/etc/nginx/ep1.conf", "-t"], check=True, capture_output=True)
        print("PASS nginx -t")
        ready = False
        for _ in range(25):
            try:
                code, _, _ = request("/")
                if code == 200:
                    ready = True
                    break
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                time.sleep(0.2)
        assert ready, "nginx smoke container not serving"
        for code in (502, 503, 504):
            status, headers, body = request("/fail" + str(code))
            assert status == code, (code, status)
            assert "text/html" in headers.get("Content-Type", ""), (code, headers)
            assert 'data-error-code="' + str(code) + '"' in body, (code, body[:250])
            assert "QuangIT" in body and "<style>" in body and "<svg" in body, code
            assert "no-store" in headers.get("Cache-Control", ""), (code, headers)
            print("PASS HTTP", code, "offline HTML (" + str(len(body)) + " chars)")
        status, _, _ = request("/502.html")
        assert status == 404, "Internal-only HTML must not be directly readable"
        print("PASS internal-only fallback")
        status, headers, body = request("/api/fault")
        assert status == 502 and "application/json" in headers.get("Content-Type", "")
        result = json.loads(body)
        assert result["status"] is False and result["code"] == 502 and result["data"] is None
        print("PASS JSON API upstream error")
        status, _, _ = request("/", method="HEAD")
        assert status == 200
        print("PASS ordinary pages and HEAD unaffected")
    finally:
        subprocess.run(["docker", "rm", "-f", NAME], capture_output=True, text=True)
        upstream.shutdown()


if __name__ == "__main__":
    main()
