"""Real Fleet request transport regression; run as root on a disposable Linux host."""
import grp
import http.server
import json
import os
from pathlib import Path
import pwd
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request


def main():
    assert os.geteuid() == 0, 'Run with sudo on the disposable test host'
    root = Path(__file__).resolve().parents[2]
    class Backend(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers['Content-Length']))
            payload = json.dumps({'success': False, 'source': 'application', 'received': len(body)}).encode()
            self.send_response(500)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        def log_message(self, *_):
            pass
    backend = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Backend)
    thread = threading.Thread(target=backend.serve_forever, daemon=True)
    thread.start()
    try:
        with tempfile.TemporaryDirectory(prefix='qit-nginx-body-') as directory:
            folder = Path(directory)
            folder.chmod(0o755)
            blocked = folder / 'body'
            blocked.mkdir()
            account = pwd.getpwnam('nobody')
            group = grp.getgrgid(account.pw_gid).gr_name
            with socket.socket() as listener:
                listener.bind(('127.0.0.1', 0))
                port = listener.getsockname()[1]
            options = folder / 'options.json'
            options.write_text(json.dumps({'root': directory, 'proxyPort': port}))
            php = "define('VF_PRIMARY_CONFIG_FILE'," + json.dumps(str(options)) + ");require " + json.dumps(str(root / 'scripts/vps-primary-agent.php')) + ";echo vpNginxConfig(['primary'=>['port'=>" + str(backend.server_port) + ",'ready'=>true]]);"
            source = subprocess.check_output(['php', '-r', php], text=True)
            assert 'proxy_request_buffering off;' in source
            source = 'user nobody ' + group + ';\n' + source
            source = source.replace('http { access_log off;', 'http { access_log off; client_body_temp_path ' + str(blocked) + ';')
            for legacy in [True, False]:
                config = folder / 'nginx.conf'
                config.write_text(source.replace(' proxy_request_buffering off;', '') if legacy else source)
                process = subprocess.Popen(['/usr/sbin/nginx', '-p', directory + '/', '-c', str(config), '-g', 'daemon off;'], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                try:
                    for _ in range(100):
                        assert process.poll() is None, process.stderr.read().decode()
                        try:
                            with socket.create_connection(('127.0.0.1', port), timeout=0.1):
                                break
                        except OSError:
                            time.sleep(0.02)
                    else:
                        raise AssertionError('proxy did not start')
                    # Reproduce ownership taken by a second Nginx worker account.
                    os.chown(blocked, 0, 0)
                    blocked.chmod(0o700)
                    sizes = [262144] if legacy else [262144, 2097152]
                    for size in sizes:
                        req = urllib.request.Request('http://127.0.0.1:' + str(port) + '/api/admin/code-editor/save', data=b'x' * size, headers={'Content-Type': 'application/json'})
                        try:
                            urllib.request.urlopen(req, timeout=10)
                            raise AssertionError('expected explicit HTTP 500')
                        except urllib.error.HTTPError as response:
                            assert response.code == 500
                            payload = response.read()
                            if legacy:
                                assert 'text/html' in response.headers['Content-Type']
                                assert b'nginx' in payload
                                print('PASS reproduced legacy HTML 500 before application', flush=True)
                            else:
                                assert 'application/json' in response.headers['Content-Type']
                                assert json.loads(payload)['received'] == size
                                print('PASS streamed', size, 'bytes and preserved application JSON 500', flush=True)
                finally:
                    process.terminate()
                    process.communicate(timeout=5)
    finally:
        backend.shutdown()
        backend.server_close()


if __name__ == '__main__':
    main()
