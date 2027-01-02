"""Manual isolated regression. Run unprivileged on Linux with nginx, njs, PHP and a private network namespace."""
from contextlib import contextmanager
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
MODULE = Path(os.environ.get("NJS_MODULE", "/usr/lib/nginx/modules/ngx_http_js_module.so"))
SCRIPT = ROOT / "standalone-installer/production-update.mjs"
CODES = (502, 503, 504)


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def config(site, port, upstream, mode):
    # Synthetic 503/504 allow deterministic testing of the same error locations.
    # The 502 is also exercised against a real connection refusal.
    routes = ""
    for code in CODES:
        routes += f"location = /fail{code} {{ return {code}; }}\n"
        for prefix in ("api", "socket.io"):
            error = f"error_page {code} = @ismd5_api_{code};" if mode == "sample" else ""
            routes += f"location = /{prefix}/fail{code} {{ {error} return {code}; }}\n"
    if mode == "sample":
        pages = (ROOT / "deploy/nginx-error-pages.conf.example").read_text()
        pages = pages.replace("/www/wwwroot/quangit.pro", str(site))
        pages = pages.replace("/etc/nginx/ismd5-production-update.mjs", str(SCRIPT))
        conf = (f"load_module {MODULE}; pid {site}/nginx.pid; error_log stderr; events {{}} http {{ "
                f"access_log off; server {{ listen 127.0.0.1:{port};\n{pages}\n{routes}"
                f"location / {{ proxy_pass http://127.0.0.1:{upstream}; }} }} }}")
    else:
        options = {"repository": str(site), "root": str(site), "proxyPort": port,
                   "productionUpdateNjs": {"module": str(MODULE if mode == "fleet" else site / "missing"),
                                           "script": str(SCRIPT)}}
        (site / "options").write_text(json.dumps(options))
        php = ('define("VF_PRIMARY_CONFIG_FILE", $argv[1]); require "scripts/vps-primary-agent.php";'
               'echo vpNginxConfig(["primary"=>["port"=>(int)$argv[2], "ready"=>true]]);')
        conf = subprocess.check_output(["php", "-r", php, str(site / "options"), str(upstream)],
                                       text=True, cwd=ROOT)
        conf = conf.replace("server_name _;", "server_name _;\n" + routes)
    temp = " ".join(f"{name}_temp_path {site}/{name};" for name in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi"))
    return conf.replace("http {", "http { " + temp + "\n", 1)


@contextmanager
def nginx(site, mode):
    port = free_port()
    with socket.socket() as refused:
        refused.bind(("127.0.0.1", 0))
        conf = config(site, port, refused.getsockname()[1], mode)
        (site / "nginx.conf").write_text(conf)
        cmd = ["nginx", "-e", "stderr", "-p", str(site) + "/", "-c", str(site / "nginx.conf")]
        subprocess.run(cmd + ["-t"], check=True)
        with (site / "stderr").open("ab") as log:
            proc = subprocess.Popen(cmd + ["-g", "daemon off;"], stderr=log)
            try:
                deadline = time.monotonic() + 5
                while True:
                    try:
                        with socket.create_connection(("127.0.0.1", port), timeout=1):
                            break
                    except OSError:
                        if proc.poll() is not None or time.monotonic() > deadline:
                            raise RuntimeError((site / "stderr").read_text())
                        time.sleep(0.02)
                yield port
            finally:
                proc.terminate()
                proc.wait(timeout=5)


def request(port, path):
    client = HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        client.request("GET", path)
        response = client.getresponse()
        return response.status, response.headers, response.read()
    finally:
        client.close()


class GatewayLease(unittest.TestCase):
    def setUp(self):
        self.assertNotEqual(os.geteuid(), 0, "run unprivileged")
        self.assertTrue(MODULE.is_file(), "set NJS_MODULE to a compatible ngx_http_js_module.so")
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.site = Path(temp.name)
        self.marker = self.site / "locales/runtime/.managed-production-update"
        self.marker.parent.mkdir(parents=True)
        for folder in ["error-pages", "deploy/error-pages"]:
            shutil.copytree(ROOT / "deploy/error-pages", self.site / folder)

    def check_pages(self, port, active):
        for path, code in [("/down", 502)] + [(f"/fail{c}", c) for c in CODES]:
            status, headers, body = request(port, path)
            self.assertEqual(status, code)
            self.assertEqual(headers.get("X-Production-Update"), "1" if active else None)
            self.assertEqual(headers.get("Retry-After"), "20" if active else None)
            page = "updating" if active else str(code)
            self.assertEqual(body, (self.site / f"deploy/error-pages/{page}.html").read_bytes())
        for prefix in ("api", "socket.io"):
            for code in CODES:
                status, headers, body = request(port, f"/{prefix}/fail{code}")
                self.assertEqual(status, code)
                self.assertNotIn("X-Production-Update", headers)
                self.assertEqual(headers.get_content_type(), "application/json")
                payload = json.loads(body)
                messages = {502: "Máy chủ ứng dụng tạm thời không phản hồi",
                            503: "Dịch vụ tạm thời không khả dụng", 504: "Máy chủ phản hồi quá chậm"}
                self.assertEqual(payload, dict(status=False, code=code, message=messages[code],
                                               messageKey=None, data=None))

    def test_expiry_renewal_restart(self):
        for mode in ("sample", "fleet"):
            with self.subTest(mode=mode), nginx(self.site, mode) as port:
                self.check_pages(port, False)
                self.marker.touch()
                for age, expected in [(0, True), (120, False), (-30, False), (1, True), (91, False)]:
                    os.utime(self.marker, (time.time() - age,) * 2)
                    self.check_pages(port, expected)
            with self.subTest(restart=mode), nginx(self.site, mode) as port:
                self.check_pages(port, False)
                self.marker.unlink()
                self.marker.symlink_to(self.site / "nginx.conf")
                self.check_pages(port, False)
                self.marker.unlink()
                self.marker.touch()
                self.check_pages(port, True)
                self.marker.unlink()
                self.check_pages(port, False)

    def test_rollback_without_update_page(self):
        self.marker.touch()
        (self.site / "deploy/error-pages/updating.html").unlink()
        for mode in ("sample", "fleet"):
            with self.subTest(mode=mode), nginx(self.site, mode) as port:
                self.check_pages(port, False)

    def test_fleet_without_module(self):
        self.marker.touch()
        with nginx(self.site, "fallback") as port:
            self.check_pages(port, False)


if __name__ == "__main__":
    unittest.main(verbosity=2)
