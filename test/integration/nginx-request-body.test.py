"""Real Fleet request transport regression; run as root on a disposable Linux host."""
import grp
import http.server
import json
import os
from pathlib import Path
import pwd
import socket
import shutil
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
        # A real Node server rejects authorization before reading a streamed body.
        # Keeping HTTP/1.1 persistent upstream connections avoids resetting unread data.
        script = "const http=require('node:http');const server=http.createServer((req,res)=>{res.writeHead(401,{'Content-Type':'application/json'});res.end(JSON.stringify({source:'application',error:'unauthorized',connection:req.headers.connection||null}));});server.listen(0,'127.0.0.1',()=>console.log(server.address().port));"
        node = subprocess.Popen([os.environ.get('NODE_BIN') or shutil.which('node'), '-e', script], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            node_port = int(node.stdout.readline().strip())
            with tempfile.TemporaryDirectory(prefix='qit-nginx-early-') as directory:
                folder = Path(directory)
                folder.chmod(0o755)
                with socket.socket() as listener:
                    listener.bind(('127.0.0.1', 0))
                    port = listener.getsockname()[1]
                options = folder / 'options.json'
                options.write_text(json.dumps({'root': directory, 'proxyPort': port}))
                php = "define('VF_PRIMARY_CONFIG_FILE'," + json.dumps(str(options)) + ");require " + json.dumps(str(root / 'scripts/vps-primary-agent.php')) + ";echo vpNginxConfig(['primary'=>['port'=>" + str(node_port) + ",'ready'=>true]]);"
                source = subprocess.check_output(['php', '-r', php], text=True)
                config = folder / 'nginx.conf'
                config.write_text(source)
                process = subprocess.Popen(['/usr/sbin/nginx', '-p', directory + '/', '-c', str(config), '-g', 'daemon off;'], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                try:
                    for _ in range(100):
                        assert process.poll() is None, process.stderr.read().decode()
                        try:
                            with socket.create_connection(('127.0.0.1', port), timeout=0.1): break
                        except OSError: time.sleep(0.02)
                    else: raise AssertionError('early response proxy did not start')
                    for index in range(20):
                        size = 262144 if index % 2 else 2097152
                        result = subprocess.check_output(['curl', '-sS', '--max-time', '10', '-H', 'Content-Type: application/json', '--data-binary', '@-', '-w', '\n%{http_code}', 'http://127.0.0.1:' + str(port) + '/api/admin/code-editor/save'], input=b'x' * size).decode()
                        payload, status = result.rsplit('\n', 1)
                        assert status == '401', (index, status, payload[:200])
                        value = json.loads(payload)
                        assert value['source'] == 'application' and value['connection'] is None
                    print('PASS 20 early Node authorization rejections preserve JSON 401 for 256 KiB/2 MiB bodies', flush=True)
                finally:
                    process.terminate()
                    process.communicate(timeout=5)
        finally:
            node.terminate()
            node.communicate(timeout=5)
    finally:
        backend.shutdown()
        backend.server_close()


if __name__ == '__main__':
    main()
