"""Fixed local RPC for a host which has already provisioned QuangIT Realtime."""
import os
from pathlib import Path
import socket
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SOCKET = Path("/run/quangit-realtime-ops/control.sock")
ACTIONS = {b"status", b"start", b"stop", b"upgrade", b"rollback"}


def execute(command):
    if command not in ACTIONS:
        return b"denied"
    try:
        result = subprocess.run(
            ["/bin/bash", str(ROOT / "scripts/realtime-service.sh"), command.decode("ascii")],
            cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, timeout=100, check=False)
        return b"ok" if result.returncode == 0 else b"failed"
    except (OSError, subprocess.TimeoutExpired):
        return b"failed"


def serve():
    if SOCKET.is_socket():
        SOCKET.unlink()
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        sock.bind(str(SOCKET))
        os.chown(SOCKET, 0, 1000)
        os.chmod(SOCKET, 0o660)
        sock.listen(2)
        while True:
            client, _ = sock.accept()
            with client:
                client.settimeout(2)
                try:
                    request = client.makefile("rb").readline(16)
                    if request.endswith(b"\n"):
                        client.sendall(execute(request[:-1]))
                except OSError:
                    continue


if __name__ == "__main__":
    serve()
