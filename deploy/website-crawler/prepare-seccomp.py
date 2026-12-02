"""Derive the crawler worker profile from the pinned Playwright profile."""

import hashlib
import json
import sys
from pathlib import Path

PLAYWRIGHT_PROFILE_SHA256 = "cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849"

if len(sys.argv) != 2:
    raise SystemExit("Usage: prepare-seccomp.py playwright-seccomp.json > crawler-seccomp.json")

source = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(source).hexdigest() != PLAYWRIGHT_PROFILE_SHA256:
    raise SystemExit("Expected the official Playwright v1.64.1 seccomp profile")

profile = json.loads(source)
# Chromium uses chroot inside its user namespace. Docker still drops every
# container capability and the kernel checks the capability in that namespace.
profile["syscalls"].append({"names": ["chroot"], "action": "SCMP_ACT_ALLOW"})
print(json.dumps(profile))
