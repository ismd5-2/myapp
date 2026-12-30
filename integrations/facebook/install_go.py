"""Image build only. The hash-locked Python wheel provides the independent release pins."""
import hashlib
import platform
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path("/opt/quangit-facebook")
sys.path.insert(0, str(ROOT))
from fbchat_v2._messaging._bridge_checksums import BRIDGE_RELEASE_VERSION, BRIDGE_SHA256


def install(root=ROOT):
    arch = {"x86_64": "amd64", "aarch64": "arm64"}[platform.machine()]
    asset = f"fbchat-bridge-e2ee-linux-{arch}"
    expected = BRIDGE_SHA256[asset]
    url = f"https://github.com/m008v/fbchat-v2/releases/download/v{BRIDGE_RELEASE_VERSION}/{asset}"
    directory = root / "bin"
    directory.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=directory) as tmp:
        download = Path(tmp) / asset
        subprocess.run(["curl", "-fsSL", "--proto", "=https", "--max-redirs", "4", "--retry", "3",
                        "--max-time", "90", "--max-filesize", "67108864", "-o", str(download), url], check=True)
        if hashlib.sha256(download.read_bytes()).hexdigest() != expected:
            raise ValueError("Invalid fbchat Go release checksum")
        download.chmod(0o555)
        download.replace(directory / "fbchat-bridge-e2ee")
        (directory / "fbchat-bridge-e2ee.sha256").write_text(expected + "\n", encoding="ascii")


if __name__ == "__main__":
    install()
