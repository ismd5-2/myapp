#!/usr/bin/env python3
"""UI-only ephemeral lifecycle. Shares the Admission host slot and lock."""
import importlib.util
from pathlib import Path
import re
import signal
import stat
import sys

spec = importlib.util.spec_from_file_location("life", Path(__file__).with_name("ci-admission-lifecycle.py"))
life = importlib.util.module_from_spec(spec)
spec.loader.exec_module(life)
BASE_VM = life.VM


class UIVM(BASE_VM):
    def __init__(self):
        super().__init__()
        self.memory_mb = 3072
        self.memory_limit_mb = 3800
        self.extra_iso = self.vm / "ui-tools.iso"

    def preflight(self):
        super().preflight()
        life.require(self.extra_iso.is_file() and not self.extra_iso.is_symlink(),
                     "UI read-only tools ISO missing")
        checksum = self.admin / "ui-candidate" / "ui-tools.sha256"
        st = checksum.lstat()
        life.require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o077,
                     "UI media checksum must be root-owned private file")
        expected = checksum.read_text().strip()
        actual = life.command("sha256sum", str(self.extra_iso), timeout=30).stdout.split()[0]
        life.require(re.fullmatch(r"[a-f0-9]{64}", expected) and expected == actual,
                     "UI media checksum mismatch")
        available = int(re.search(r"^MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text(), re.M).group(1))
        life.require(available >= 4800 * 1024, "UI guest requires 4800 MiB available host RAM")

    def install(self):
        super().install()
        installer = Path(__file__).with_name("ci-ui-guest-install.sh").read_text()
        r = self.ssh("sudo bash -s", installer, timeout=300, check=False)
        if r.returncode:
            # Before registration only: no tokens in this diagnostic.
            print("UI installer diagnostic:", r.stderr[-1800:], r.stdout[-1000:], flush=True)
            raise life.LifecycleError("UI tools installation failed")
        life.require("UI_GUEST_TOOLS_PASS" in r.stdout, "UI browser smoke unavailable")
        print("UI_GUEST_TOOLS_PASS", flush=True)


def main():
    life.VM = UIVM
    life.PREFIX = "qit-ui-"
    life.LABEL = "quangit-ui-isolated"
    if any(a.startswith("--queue-key") for a in sys.argv):
        raise life.LifecycleError("Admission queue cannot launch UI")
    life.main()


if __name__ == "__main__":
    def interrupted(signum, frame):
        raise life.LifecycleError("interrupted; cleanup requested")
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        main()
    except Exception as exc:
        print("UI lifecycle failed: " + (str(exc) if isinstance(exc, life.LifecycleError) else type(exc).__name__), file=sys.stderr)
        sys.exit(1)
