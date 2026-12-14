#!/usr/bin/env python3
"""Guest-only A4 UI checks on a disposable emulator; no credentials or form submissions."""
import argparse
import hashlib
import os
import json
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET

PACKAGE = "com.ismd5.app"
DEFAULTS = Path(__file__).resolve().parents[1] / "android/native/gradle.properties"
SITE_HOST = os.environ.get("ISMD5_SITE_HOST") or re.search(
    r"^defaultSiteHost=(.+)$", DEFAULTS.read_text(), re.MULTILINE).group(1)
if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", SITE_HOST):
    raise ValueError("Invalid ISMD5_SITE_HOST")
CHECKS = {"en-light-cold-start", "keyboard", "keyboard-back", "forgot", "back-to-login",
          "en-dark", "vi-dark", "vi-landscape-top", "vi-landscape-scroll",
          "guest-process-restart", "offline", "retry-reconnected"}


class Blocked(RuntimeError):
    """A positively identified environment prerequisite or system ANR."""


class Adb:
    def __init__(self, executable, serial):
        self.prefix = [executable, "-s", serial]

    def shell(self, *command):
        result = subprocess.run(self.prefix + ["shell"] + list(command),
                                capture_output=True, text=True, timeout=30)
        if result.returncode:
            raise RuntimeError("ADB shell command failed: " + command[0])
        return result.stdout.strip()

    def png(self, path):
        with path.open("wb") as output:
            subprocess.run(self.prefix + ["exec-out", "screencap", "-p"],
                           stdout=output, stderr=subprocess.DEVNULL, check=True, timeout=30)


def bounds(node):
    values = list(map(int, re.findall(r"\d+", node.attrib.get("bounds", ""))))
    if len(values) != 4 or values[2] <= values[0] or values[3] <= values[1]:
        raise AssertionError("Invalid visible UI bounds")
    return values


class Smoke:
    required_checks = CHECKS

    def __init__(self, device, out, wait_seconds=120):
        self.device, self.out, self.wait_seconds = device, Path(out), wait_seconds
        self.original = None
        self.report = {"schemaVersion": 2, "status": "RUNNING", "packageName": PACKAGE,
                       "scope": "guest emulator only", "checks": [], "cleanupErrors": [],
                       "runnerSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}

    def shell(self, *command):
        return self.device.shell(*command)

    def app_nodes(self, root):
        return [n for n in root.iter("node") if n.attrib.get("package") == PACKAGE]

    def hierarchy(self):
        result = self.shell("uiautomator", "dump", "/sdcard/native-a4-smoke.xml")
        # A failed dump can leave an older XML file. Never read that stale file.
        if "dumped to:" not in result:
            return ET.Element("hierarchy")
        root = ET.fromstring(self.shell("cat", "/sdcard/native-a4-smoke.xml"))
        for node in root.iter("node"):
            text = node.attrib.get("text", "")
            if node.attrib.get("package") == "android" and any(
                    word in text.casefold() for word in ("isn't responding", "is not responding", "không phản hồi")):
                ET.ElementTree(root).write(self.out / "anr.xml", encoding="utf-8")
                self.device.png(self.out / "anr.png")
                if text.startswith(("System UI", "Quickstep", "com.android.systemui", "com.android.launcher3")):
                    raise Blocked("SYSTEM_ANR: " + text)
                raise AssertionError("APPLICATION_ANR: " + text)
        return root

    def wait_text(self, text):
        deadline = time.monotonic() + self.wait_seconds
        while time.monotonic() < deadline:
            root = self.hierarchy()
            if any(text in n.attrib.get("text", "") for n in self.app_nodes(root)):
                return root
            time.sleep(min(1, self.wait_seconds))
        raise AssertionError("UI did not show app text: " + text)

    def capture(self, name, expected):
        root = self.wait_text(expected)
        ET.ElementTree(root).write(self.out / (name + ".xml"), encoding="utf-8")
        self.device.png(self.out / (name + ".png"))
        self.report["checks"].append({"check": name, "result": "PASS", "expectedText": expected})
        self.save()
        print("PASS " + name, flush=True)
        return root

    def save(self):
        (self.out / "results.json").write_text(json.dumps(self.report, indent=2) + "\n")

    def tap(self, text):
        root = self.wait_text(text)
        parents = {child: parent for parent in root.iter() for child in parent}
        node = next((n for n in self.app_nodes(root) if n.attrib.get("text") == text), None)
        assert node is not None, "Exact app label missing"
        while node.attrib.get("clickable") != "true" and node in parents:
            node = parents[node]
        assert node.attrib.get("clickable") == "true" and node.attrib.get("enabled") == "true", "Control is not enabled"
        x1, y1, x2, y2 = bounds(node)
        self.shell("input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))

    def launch(self):
        # One ActivityManager command avoids resuming the launcher between stop and start.
        self.shell("am", "start", "-S", "-W", "-n", PACKAGE + "/.MainActivity")

    def wait_ime(self, shown):
        deadline = time.monotonic() + 30
        expected = "mInputShown=" + str(shown).lower()
        while time.monotonic() < deadline:
            if expected in self.shell("dumpsys", "input_method"):
                return
            time.sleep(1)
        raise AssertionError("Keyboard visibility did not become " + str(shown))

    def wait_network(self):
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            # This disposable project's origin answers ICMP; this is not a general HTTP health assertion.
            try:
                if "1 received" in self.shell("ping", "-c", "1", "-W", "2", SITE_HOST):
                    return
            except RuntimeError:
                pass
            time.sleep(2)
        raise Blocked("EMULATOR_NETWORK_UNAVAILABLE")

    def prepare(self):
        if self.shell("getprop", "ro.kernel.qemu") != "1":
            raise Blocked("Disposable emulator required; no settings changed")
        if self.shell("getprop", "sys.boot_completed") != "1":
            raise Blocked("Android boot incomplete; no settings changed")
        api = self.shell("getprop", "ro.build.version.sdk")
        if not api.isdigit() or int(api) < 33:
            raise Blocked("API33+ required for per-app locale checks")
        info = self.shell("dumpsys", "package", PACKAGE)
        version = re.search(r"\bversionCode=(\d+)\b", info)
        if not version:
            raise Blocked("Install the verified native APK with the device gate first")
        locale = re.search(r"\[([^\]]*)\]", self.shell("cmd", "locale", "get-app-locales", PACKAGE))
        if locale is None:
            raise Blocked("Cannot snapshot app locales")
        values = {}
        for namespace, key in [("secure", "ui_night_mode"), ("system", "accelerometer_rotation"),
                               ("system", "user_rotation"), ("global", "wifi_on"), ("global", "mobile_data")]:
            values[key] = self.shell("settings", "get", namespace, key)
        if values["ui_night_mode"] not in ("null", "0", "1", "2") or any(
                values[key] not in ("0", "1") for key in ("wifi_on", "mobile_data")):
            raise Blocked("Unsupported emulator settings; no settings changed")
        if values["ui_night_mode"] == "null":
            mode = re.search(r"Night mode:\s*(auto|no|yes)\b", self.shell("cmd", "uimode", "night"))
            if mode is None:
                raise Blocked("Cannot snapshot default night mode")
            values["night_restore"] = mode[1]
        else:
            values["night_restore"] = {"0": "auto", "1": "no", "2": "yes"}[values["ui_night_mode"]]
        values["locale"] = locale[1]
        self.original = values
        self.report.update({"api": int(api), "installedVersionCode": int(version[1])})
        self.wait_network()

    def exercise(self):
        self.shell("input", "keyevent", "82")
        self.shell("cmd", "locale", "set-app-locales", PACKAGE, "--locales", "en")
        self.shell("cmd", "uimode", "night", "no")
        self.launch()
        root = self.capture("en-light-cold-start", "Forgot password")
        field = next((n for n in self.app_nodes(root) if n.attrib.get("class") == "android.widget.EditText"), None)
        assert field is not None, "Accessible identifier input required"
        x1, y1, x2, y2 = bounds(field)
        self.shell("input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
        self.wait_ime(True)
        self.capture("keyboard", "Email or username")
        self.shell("input", "keyevent", "4")
        self.wait_ime(False)
        self.capture("keyboard-back", "Forgot password")
        self.tap("Forgot password")
        self.capture("forgot", "Send instructions")
        self.shell("input", "keyevent", "4")
        self.capture("back-to-login", "Forgot password")
        self.shell("cmd", "uimode", "night", "yes")
        self.capture("en-dark", "Forgot password")
        self.shell("cmd", "locale", "set-app-locales", PACKAGE, "--locales", "vi")
        self.launch()
        self.capture("vi-dark", "Quên mật khẩu")
        self.shell("settings", "put", "system", "accelerometer_rotation", "0")
        self.shell("settings", "put", "system", "user_rotation", "1")
        root = self.capture("vi-landscape-top", "Chào mừng trở lại")
        scroll = next((n for n in self.app_nodes(root) if n.attrib.get("scrollable") == "true"), None)
        assert scroll is not None, "Landscape form must scroll"
        x1, y1, x2, y2 = bounds(scroll)
        assert y2 - y1 > 64 and x2 - x1 > 16
        for _ in range(2):
            self.shell("input", "swipe", str(x1 + 8), str(y2 - 12), str(x1 + 8), str(y1 + 32), "400")
        self.capture("vi-landscape-scroll", "Quên mật khẩu")
        self.shell("settings", "put", "system", "user_rotation", "0")
        self.launch()
        self.capture("guest-process-restart", "Quên mật khẩu")
        self.shell("svc", "wifi", "disable")
        self.shell("svc", "data", "disable")
        self.launch()
        root = self.capture("offline", "Thử lại")
        assert not any(n.attrib.get("text") in ("Đăng nhập Quản Trị", "Admin sign-in") for n in self.app_nodes(root))
        self.shell("svc", "wifi", "enable")
        self.shell("svc", "data", "enable")
        self.wait_network()
        self.tap("Thử lại")
        self.capture("retry-reconnected", "Quên mật khẩu")

    def restore(self):
        if self.original is None:
            return
        old = self.original
        operations = [
            ("wifi", ("svc", "wifi", "enable" if old["wifi_on"] == "1" else "disable")),
            ("data", ("svc", "data", "enable" if old["mobile_data"] == "1" else "disable")),
            ("night", ("cmd", "uimode", "night", old["night_restore"])),
            ("locale", ("cmd", "locale", "set-app-locales", PACKAGE) + (("--locales", old["locale"]) if old["locale"] else ()))
        ]
        if old["ui_night_mode"] == "null":
            operations.append(("night_default", ("settings", "delete", "secure", "ui_night_mode")))
        for key in ("user_rotation", "accelerometer_rotation"):
            command = ("settings", "delete", "system", key) if old[key] == "null" else ("settings", "put", "system", key, old[key])
            operations.append((key, command))
        for name, command in operations:
            try:
                self.shell(*command)
            except Exception:
                self.report["cleanupErrors"].append(name)

    def run(self):
        if not self.out.is_absolute() or self.out.exists():
            raise ValueError("Use a new absolute evidence directory")
        self.out.mkdir(parents=True, mode=0o700)
        try:
            self.prepare()
            self.exercise()
            completed = [x["check"] for x in self.report["checks"]]
            assert len(completed) == len(self.required_checks) and set(completed) == self.required_checks, "Incomplete check matrix"
            self.report["status"] = "PASS"
        except Blocked as error:
            self.report.update(status="BLOCKED", reason=str(error))
        except Exception as error:
            self.report.update(status="FAIL", reason=type(error).__name__ + ": " + str(error))
        finally:
            self.restore()
            if self.report["cleanupErrors"] and self.report["status"] == "PASS":
                self.report.update(status="FAIL", reason="CLEANUP_FAILED")
            self.save()
        print("A4_SMOKE_" + self.report["status"] + ": " + str(self.out), flush=True)
        return {"PASS": 0, "BLOCKED": 3, "FAIL": 1}[self.report["status"]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adb", default="/opt/android-sdk/platform-tools/adb")
    parser.add_argument("--serial", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if not args.out.is_absolute() or args.out.exists():
        parser.error("--out must be a new absolute directory")
    return Smoke(Adb(args.adb, args.serial), args.out).run()


if __name__ == "__main__":
    raise SystemExit(main())
