#!/usr/bin/env python3
"""Credential-free UI smoke of an already installed native APK on a disposable emulator."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--adb", default="/opt/android-sdk/platform-tools/adb")
parser.add_argument("--serial", required=True)
parser.add_argument("--out", type=Path, required=True)
args = parser.parse_args()
PACKAGE = "com.ismd5.app"
prefix = [args.adb, "-s", args.serial]


def adb(*command):
    return subprocess.check_output(prefix + list(command), timeout=90).decode().strip()


def shell(*command):
    return adb("shell", *command)


assert shell("getprop", "ro.kernel.qemu") == "1", "Only a disposable emulator is allowed"
assert shell("getprop", "sys.boot_completed") == "1", "Android must finish booting"
assert args.out.is_absolute() and not args.out.exists()
args.out.mkdir(parents=True, mode=0o700)
checks = []


def hierarchy():
    shell("rm", "-f", "/sdcard/native-a4-smoke.xml")
    result = shell("uiautomator", "dump", "/sdcard/native-a4-smoke.xml")
    if "dumped to:" not in result:
        return ET.Element("hierarchy")
    return ET.fromstring(shell("cat", "/sdcard/native-a4-smoke.xml"))


def wait_text(text, timeout=120):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        root = hierarchy()
        if any(text in node.attrib.get("text", "") for node in root.iter("node")):
            return root
        time.sleep(2)
    raise AssertionError("UI did not show: " + text)


def tap(text):
    root = wait_text(text)
    nodes = [n for n in root.iter("node") if n.attrib.get("text") == text]
    assert nodes, "Exact text not found: " + text
    bounds = list(map(int, re.findall(r"\d+", nodes[-1].attrib["bounds"])))
    shell("input", "tap", str((bounds[0] + bounds[2]) // 2), str((bounds[1] + bounds[3]) // 2))


def capture(name, expected):
    root = wait_text(expected)
    ET.ElementTree(root).write(args.out / (name + ".xml"), encoding="utf-8")
    with (args.out / (name + ".png")).open("wb") as output:
        subprocess.run(prefix + ["exec-out", "screencap", "-p"], stdout=output, check=True, timeout=60)
    checks.append({"check": name, "result": "PASS", "expectedText": expected})
    (args.out / "results.json").write_text(json.dumps(checks, indent=2) + "\n")
    print("PASS " + name, flush=True)


def launch():
    shell("am", "force-stop", PACKAGE)
    shell("am", "start", "-W", "-n", PACKAGE + "/.MainActivity")


try:
    shell("input", "keyevent", "82")
    shell("cmd", "locale", "set-app-locales", PACKAGE, "--locales", "en")
    shell("cmd", "uimode", "night", "no")
    launch()
    capture("en-light-cold-start", "Forgot password")
    fields = [n for n in hierarchy().iter("node") if n.attrib.get("class") == "android.widget.EditText"]
    assert fields, "Identifier input must be accessible"
    bounds = list(map(int, re.findall(r"\d+", fields[0].attrib["bounds"])))
    shell("input", "tap", str((bounds[0] + bounds[2]) // 2), str((bounds[1] + bounds[3]) // 2))
    time.sleep(2)
    assert "mInputShown=true" in shell("dumpsys", "input_method"), "Keyboard must open"
    capture("keyboard", "Email or username")
    shell("input", "keyevent", "4")
    time.sleep(1)
    assert "mInputShown=false" in shell("dumpsys", "input_method"), "Back must dismiss keyboard"
    capture("keyboard-back", "Forgot password")
    tap("Forgot password")
    capture("forgot", "Send instructions")
    shell("input", "keyevent", "4")
    capture("back-to-login", "Forgot password")
    # No identifiers, passwords, credentials or account-changing submissions.
    shell("cmd", "uimode", "night", "yes")
    capture("en-dark", "Forgot password")
    shell("cmd", "locale", "set-app-locales", PACKAGE, "--locales", "vi")
    launch()
    capture("vi-dark", "Quên mật khẩu")
    shell("settings", "put", "system", "accelerometer_rotation", "0")
    shell("settings", "put", "system", "user_rotation", "1")
    capture("vi-landscape-top", "Chào mừng trở lại")
    shell("input", "swipe", "85", "270", "85", "80", "400")
    shell("input", "swipe", "85", "270", "85", "80", "400")
    capture("vi-landscape-scroll", "Quên mật khẩu")
    shell("settings", "put", "system", "user_rotation", "0")
    # Cold process restart is distinct from authenticated process-death acceptance.
    launch()
    capture("guest-process-restart", "Quên mật khẩu")
    shell("svc", "wifi", "disable")
    shell("svc", "data", "disable")
    launch()
    root = capture("offline", "Thử lại")
    current = hierarchy()
    assert not any(n.attrib.get("text") in ("Đăng nhập Quản Trị", "Admin sign-in") for n in current.iter("node"))
    shell("svc", "wifi", "enable")
    shell("svc", "data", "enable")
    deadline = time.monotonic() + 90
    while True:
        probe = subprocess.run(prefix + ["shell", "ping", "-c", "1", "-W", "2", "quangit.pro"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        if probe.returncode == 0:
            break
        assert time.monotonic() < deadline, "Emulator network did not reconnect"
        time.sleep(2)
    tap("Thử lại")
    capture("retry-reconnected", "Quên mật khẩu")
finally:
    shell("svc", "wifi", "enable")
    shell("svc", "data", "enable")
    shell("settings", "put", "system", "user_rotation", "0")
    shell("settings", "put", "system", "accelerometer_rotation", "1")
    shell("cmd", "uimode", "night", "no")
    shell("cmd", "locale", "set-app-locales", PACKAGE, "--locales", "en")
