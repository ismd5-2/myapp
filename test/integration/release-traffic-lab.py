"""Exercise production Fleet routing on two synthetic loopback origins and a real nginx."""
import concurrent.futures as futures
import http.client
import http.server
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time

NGINX = os.getenv("NGINX_BIN", "nginx")


class Origin(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(self.server.color)

    def log_message(self, *args):
        pass


def origin(color):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Origin)
    server.request_queue_size = 100
    server.color = color
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def proof(root):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    blue, green = origin(b"blue"), origin(b"green")
    (root / "primary.json").write_text(json.dumps({"root": str(root), "proxyPort": port}))
    args = [NGINX, "-e", "stderr", "-p", str(root) + "/", "-c", str(root / "nginx.conf")]

    def configure(share):
        nodes = {"blue": {"ready": True, "port": blue.server_port},
                 "primary": {"ready": share >= 0, "port": green.server_port}}
        if share >= 0:
            nodes["primary"]["traffic"] = {"id": "a"*16, "percent": share}
        php = '''define("VF_PRIMARY_CONFIG_FILE",$argv[1]);require "scripts/vps-primary-agent.php";
        echo vpNginxConfig(json_decode($argv[2],true));'''
        config = subprocess.check_output(["php", "-r", php, str(root / "primary.json"), json.dumps(nodes)], text=True)
        dirs = " ".join(f"{n}_temp_path {root}/{n};" for n in ["client_body", "proxy", "fastcgi", "scgi", "uwsgi"])
        (root / "nginx.conf").write_text(config.replace("http {", "http { " + dirs, 1))
        subprocess.run(args+["-t"], check=True)

    def request(i, path="/"):
        client = http.client.HTTPConnection("127.0.0.1", port, timeout=4)
        try:
            client.request("GET", path, headers={"Cookie": "auth_token=session-" + str(i)})
            res = client.getresponse()
            assert res.status == 200, res.status
            return res.read()
        finally:
            client.close()

    configure(-1)
    server = subprocess.Popen(args + ["-g", "daemon off;"])
    try:
        time.sleep(.3)
        assert request(0) == b"blue"
        total = 0

        def change(share):
            configure(share)
            subprocess.run(args+["-s", "reload"], check=True)

        with futures.ThreadPoolExecutor(max_workers=5) as pool:
            for share in [0, 5, 10, 25, 50, 100, -1]:
                switching = pool.submit(change, share)
                for _ in range(80):
                    assert request(0) in (b"blue", b"green")
                switching.result()
                time.sleep(.25)
                colors = list(pool.map(request, range(400)))
                assert all(c in (b"blue", b"green") for c in colors)
                n = colors.count(b"green")
                assert n == 0 if share <= 0 else n == 400 if share == 100 else abs(n-share*4)<35, (n, share)
                for i in range(40):
                    assert request(i, "/socket.io/") == colors[i]
                total += len(colors)+120
                print("green", share, "observed", n, "of 400")
            proof_file = root / ("release-"+"a"*16+".log")
            assert len(proof_file.read_text().splitlines()) > 2400
            assert "session-" not in proof_file.read_text()
            print(total, "successful requests including reloads and fallback")
    finally:
        server.terminate()
        server.wait(timeout=10)
        blue.shutdown()
        green.shutdown()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        proof(Path(temp))
