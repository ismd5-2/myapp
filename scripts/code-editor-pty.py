#!/usr/bin/env python3
"""Private PTY bridge. A newline-delimited control stream carries base64 input and resize messages."""
import base64
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios

pid, master = pty.fork()
if pid == 0:
    os.execv("/bin/sh", ["sh", "-i"])

def resize(rows, cols):
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

resize(24, 80)
signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
pending = b""
try:
    while True:
        ready, _, _ = select.select([0, master], [], [])
        if master in ready:
            try:
                data = os.read(master, 4096)
            except OSError:
                break
            if not data:
                break
            sys.stdout.write(json.dumps({"output": base64.b64encode(data).decode("ascii")}) + "\n")
            sys.stdout.flush()
        if 0 in ready:
            chunk = os.read(0, 16384)
            if not chunk:
                break
            pending += chunk
            if len(pending) > 32768:
                break
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                msg = json.loads(line)
                if "input" in msg:
                    payload = memoryview(base64.b64decode(msg["input"], validate=True))
                    while payload:
                        payload = payload[os.write(master, payload):]
                if "rows" in msg and "cols" in msg:
                    rows, cols = int(msg["rows"]), int(msg["cols"])
                    if 2 <= rows <= 200 and 10 <= cols <= 300:
                        resize(rows, cols)
finally:
    try:
        foreground = os.tcgetpgrp(master)
        if foreground > 1:
            os.killpg(foreground, signal.SIGKILL)
    except (OSError, ProcessLookupError):
        pass
    try:
        os.close(master)
    except OSError:
        pass
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    try:
        os.waitpid(pid, 0)
    except ChildProcessError:
        pass
