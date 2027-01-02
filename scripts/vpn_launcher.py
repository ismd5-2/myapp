"""Fork clean workers before they receive credentials, without a public launch socket."""
import asyncio
from contextlib import asynccontextmanager, suppress
import ctypes
import gc
import json
import os
from pathlib import Path
import re
import signal
import socket
import struct
import sys

import vpn_gateway as vpn


def child(worker, channel):
    # Close the launch channel in the caller and drop SYS_ADMIN before reading
    # a job. no-new-privileges also prevents iproute2/OpenVPN regaining it.
    signal.signal(signal.SIGCHLD, signal.SIG_DFL)
    os.setpgid(0, 0)
    vpn.require(re.search(r"^NoNewPrivs:\s*1$", Path("/proc/self/status").read_text(), re.M))
    if worker:
        os.unshare(os.CLONE_NEWNET)
    net_admin = 1 << 12 if worker else 0
    header = (ctypes.c_uint32 * 2)(0x20080522, 0)  # Linux capability ABI v3
    caps = (ctypes.c_uint32 * 6)(net_admin, net_admin, 0, 0, 0, 0)
    libc = ctypes.CDLL(None)
    vpn.require(libc.capset(header, caps) == 0)
    libc.prctl(15, b"vpn-worker" if worker else b"vpn-dispatch", 0, 0, 0)
    job = None
    if worker:
        channel.sendall(b"isolated\n")
        with channel.makefile("rb") as stream:
            job = json.load(stream)
        vpn.require(isinstance(job, list))
    asyncio.run(vpn.serve(job, channel))


def launch_loop(control):
    # No event loop, resolver threads, inventory or other workers' file
    # descriptors here. Only the supervisor owns the other end of control.
    ctypes.CDLL(None).prctl(15, b"vpn-launcher", 0, 0, 0)
    signal.signal(signal.SIGCHLD, signal.SIG_IGN)
    while True:
        role, fds, _, _ = socket.recv_fds(control, 1, 1)
        if not role:
            return
        vpn.require(role in (b"W", b"D") and len(fds) == 1)
        with socket.socket(fileno=fds[0]) as channel:
            channel.set_inheritable(False)
            try:
                pid = os.fork()
            except OSError:
                control.sendall(struct.pack("i", 0))
                continue
            if not pid:
                control.close()
                try:
                    child(role == b"W", channel)
                finally:
                    os._exit(1)
            # Set the group from both sides so immediate cancellation is safe.
            with suppress(ProcessLookupError):
                os.setpgid(pid, pid)
            control.sendall(struct.pack("i", pid))


class Launcher:
    def __init__(self):
        self.control = None

    def _start(self, clean):
        parent, template = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        with template:
            if clean:
                # Called exactly once, before the event loop or first sync.
                gc.collect()
                gc.freeze()
                self.pid = os.fork()
                if not self.pid:
                    parent.close()
                    try:
                        launch_loop(template)
                    finally:
                        os._exit(1)
            else:
                # After startup the supervisor has secrets and DNS threads.
                # Replace a dead launcher with a fresh interpreter, never fork
                # its replacement from the running supervisor's address space.
                self.pid = os.posix_spawn(sys.executable, [sys.executable, "-IB", sys.argv[0], "template"],
                                          os.environ, file_actions=[(os.POSIX_SPAWN_DUP2, template.fileno(), 3)])
        parent.settimeout(2)
        self.control = parent

    def __enter__(self):
        self._start(clean=True)
        return self

    def __exit__(self, *exc):
        self.close()

    def close(self):
        if self.control is not None:
            self.control.close()
            self.control = None
            with suppress(ProcessLookupError):
                os.kill(self.pid, signal.SIGKILL)
            os.waitpid(self.pid, 0)

    def request(self, worker, peer):
        if self.control is None:
            self._start(clean=False)
        try:
            socket.send_fds(self.control, [b"W" if worker else b"D"], [peer.fileno()])
            return struct.unpack("i", self.control.recv(4))[0]
        except (OSError, struct.error):
            # Never match a late reply to another worker. Existing workers
            # stay live while the failed launch follows normal retry backoff.
            self.close()
            raise


@asynccontextmanager
async def spawn(control, worker):
    # Credentials only travel over the per-child stream after isolation.
    parent, peer = socket.socketpair()
    with parent:
        with peer:
            pid = control.request(worker, peer)
        vpn.require(pid > 0)
        writer = None
        try:
            reader, writer = await asyncio.open_unix_connection(sock=parent)
            yield pid, reader, writer
        finally:
            with suppress(ProcessLookupError):
                os.killpg(pid, signal.SIGKILL)
            if writer:
                writer.close()
                with suppress(OSError):
                    await writer.wait_closed()
