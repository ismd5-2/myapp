#!/usr/bin/env python3
"""Count URL Blocklist datagrams from a systemd Unix socket."""

import argparse
import hashlib
import json
import os
import re
import socket
import stat
import tempfile
import time
from pathlib import Path


INTERVAL = 15
CONTINUITY_LIMIT = 90
HOURS = 168
MAX_BYTES = 16384
MAX_COUNT = 2**53 - 1
MESSAGE = re.compile(
    rb"<[0-9]{1,3}>[A-Z][a-z]{2} [ 0-9][0-9] [0-9:]{8} qblock: "
    rb"blocklist_count ([a-f0-9]{20}) ([0-9]{10,11})[.][0-9]{3}"
)


def event_hour(message, suffix, now):
    match = MESSAGE.fullmatch(message)
    if match is None or match[1] != suffix:
        return None
    seen = int(match[2])
    return seen // 3600 if now - 600 <= seen <= now + 5 else None


def read_hours(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return {}
    with os.fdopen(fd, "rb") as source:
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise ValueError("counter snapshot must be a private file owned by the collector")
        raw = source.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("counter snapshot exceeds the size limit")
    data = json.loads(raw)
    hours = data.get("hours") if isinstance(data, dict) else None
    if not isinstance(hours, dict) or len(hours) > HOURS or any(
        re.fullmatch(r"[0-9]{6,8}", hour) is None or type(count) is not int or not 0 < count <= MAX_COUNT
        for hour, count in hours.items()
    ):
        raise ValueError("invalid counter snapshot")
    return hours


def save(path, directory_fd, data):
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".blocklist-count-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            json.dump(data, out, separators=(",", ":"))
            out.flush()
            os.fsync(out.fileno())
        os.replace(Path(name).name, path.name, src_dir_fd=directory_fd, dst_dir_fd=directory_fd)
        os.fsync(directory_fd)
    finally:
        Path(name).unlink(missing_ok=True)


def collect(receiver, path, directory_fd, suffix):
    if receiver.family != socket.AF_UNIX or receiver.type != socket.SOCK_DGRAM:
        raise ValueError("expected a Unix datagram socket")
    hours = read_hours(path)
    last_save = coverage_since = int(time.time())
    deadline = time.monotonic()
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            now = time.time()
            if not 0 <= now - last_save <= CONTINUITY_LIMIT:
                coverage_since = int(now)
            current = int(now) // 3600
            hours = {hour: count for hour, count in hours.items() if current - HOURS < int(hour) <= current}
            save(path, directory_fd, {"asOf": int(now), "coverageSince": coverage_since, "hours": hours})
            last_save = now
            deadline = time.monotonic() + INTERVAL
            continue
        receiver.settimeout(remaining)
        try:
            packet = receiver.recv(128)
        except socket.timeout:
            continue
        now = time.time()
        hour = event_hour(packet, suffix, now)
        if hour is not None:
            key = str(hour)
            hours[key] = min(MAX_COUNT, hours.get(key, 0) + 1)


def hostname(value):
    if len(value) > 253 or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                                  for label in value.split(".")):
        raise argparse.ArgumentTypeError("expected a lowercase DNS hostname")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", required=True, type=hostname)
    parser.add_argument("--state-dir", required=True, type=Path)
    args = parser.parse_args()
    if not args.state_dir.is_absolute() or os.environ.get("LISTEN_PID") != str(os.getpid()) or os.environ.get("LISTEN_FDS") != "1":
        parser.error("expected an absolute state directory and exactly one socket from systemd")
    directory_fd = os.open(args.state_dir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        directory = os.fstat(directory_fd)
        if directory.st_uid != os.geteuid() or directory.st_mode & 0o022:
            parser.error("state directory must be owned by the collector with no group or world writes")
        digest = hashlib.sha256(args.site.encode("ascii")).hexdigest()
        path = args.state_dir / ("url-blocklist-counter-" + digest + ".counts")
        with socket.socket(fileno=3) as receiver:
            collect(receiver, path, directory_fd, digest[:20].encode("ascii"))
    finally:
        os.close(directory_fd)


if __name__ == "__main__":
    main()
