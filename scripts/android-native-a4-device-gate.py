#!/usr/bin/env python3
"""A4 APK/device preflight; installation requires an explicit option."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

PACKAGE = "com.ismd5.app"
ROOT = Path(__file__).resolve().parent.parent


def run(args, timeout=90):
    result = subprocess.run([str(x) for x in args], capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        # Do not print arbitrary device output (which could contain account data).
        raise RuntimeError("Command failed: " + Path(str(args[0])).name)
    return result.stdout.strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk", type=Path, required=True)
    parser.add_argument("--sdk", type=Path, default=Path(os.environ.get("ANDROID_HOME", "/opt/android-sdk")))
    parser.add_argument("--profile", choices=("a3", "review"), default="review")
    parser.add_argument("--serial", help="Required when more than one authorized device is connected")
    parser.add_argument("--out", type=Path, required=True, help="New evidence directory; never overwritten")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--install", action="store_true", help="Install/update without clearing data")
    mode.add_argument("--fresh-install", action="store_true", help="Delete ONLY native app data by uninstalling com.ismd5.app, then install")
    args = parser.parse_args()
    if not args.apk.is_file() or not args.out.is_absolute() or args.out.exists():
        raise RuntimeError("Require an existing APK and a new absolute evidence directory")
    cert_file = "debug-certificate.json" if args.profile == "a3" else "review-certificate.json"
    cert = json.loads((ROOT / "android/native" / cert_file).read_text())
    expected = cert["sha256"].replace(":", "").lower()
    if cert["packageName"] != PACKAGE or not re.fullmatch("[a-f0-9]{64}", expected):
        raise RuntimeError("Invalid certificate pin")
    tools = args.sdk / "build-tools/35.0.0"
    report = run([tools / "apksigner", "verify", "--print-certs", args.apk])
    signers = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$", report, re.M)
    if signers != [expected]:
        raise RuntimeError("APK signer does not match selected profile")
    badging = run([tools / "aapt", "dump", "badging", args.apk])
    package = re.search(r"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'", badging, re.M)
    if not package or package[1] != PACKAGE or int(package[2]) < 1:
        raise RuntimeError("APK package/version rejected")
    adb = args.sdk / "platform-tools/adb"
    rows = run([adb, "devices", "-l"]).splitlines()
    devices = [line.split()[0] for line in rows if re.match(r"^\S+\s+device(?:\s|$)", line)]
    serial = args.serial
    if serial is None and len(devices) == 1:
        serial = devices[0]
    if serial not in devices:
        raise RuntimeError("Select one authorized Android device with --serial")
    def shell(*command):
        return run([adb, "-s", serial, "shell", *command])
    if shell("getprop", "sys.boot_completed") != "1":
        raise RuntimeError("Android boot is not complete; no installation attempted")
    api = shell("getprop", "ro.build.version.sdk")
    if not api.isdigit() or int(api) < 24:
        raise RuntimeError("Android API 24 or newer required")
    evidence = {
        "packageName": PACKAGE, "versionCode": int(package[2]), "versionName": package[3],
        "profile": args.profile, "certificateSha256": expected,
        "apkSha256": hashlib.sha256(args.apk.read_bytes()).hexdigest(),
        "device": {"model": shell("getprop", "ro.product.model"),
                   "api": int(api), "abi": shell("getprop", "ro.product.cpu.abi"),
                   "emulator": shell("getprop", "ro.kernel.qemu") == "1"},
        "mode": "fresh-install" if args.fresh_install else "install" if args.install else "preflight",
        "scope": "APK/device preflight; UI, authentication and verified links require separate evidence"
    }
    # Reserve evidence before any mutation. A collision must never trigger uninstall.
    args.out.mkdir(parents=True, exist_ok=False, mode=0o700)
    (args.out / "preflight.json").write_text(json.dumps(evidence, indent=2) + "\n")
    if args.fresh_install:
        installed = shell("pm", "list", "packages", "--user", "0", PACKAGE).splitlines()
        if "package:" + PACKAGE in installed:
            if run([adb, "-s", serial, "uninstall", PACKAGE]) != "Success":
                raise RuntimeError("Native app uninstall did not succeed")
    if args.install or args.fresh_install:
        result = run([adb, "-s", serial, "install", "-r", args.apk], timeout=180)
        if not re.search(r"^Success$", result, re.M):
            raise RuntimeError("Android did not confirm installation")
        info = shell("dumpsys", "package", PACKAGE)
        if not re.search(r"\bversionCode=" + package[2] + r"\b", info):
            raise RuntimeError("Installed version could not be confirmed")
        (args.out / "install.txt").write_text("INSTALL_PASS package=" + PACKAGE + " versionCode=" + package[2] + "\n")
    if int(api) >= 31:
        (args.out / "app-links.txt").write_text(shell("pm", "get-app-links", PACKAGE) + "\n")
    print("A4_PREFLIGHT_PASS: " + str(args.out))
    print("Installation: " + evidence["mode"] + "; physical-phone/auth/UI acceptance remains separate")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
        print("A4_BLOCKED: " + str(error), file=sys.stderr)
        sys.exit(2)
