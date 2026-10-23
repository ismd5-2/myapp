import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("a4_smoke", ROOT / "scripts/android-native-a4-emulator-smoke.py")
a4 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a4)


def xml(text="Welcome", package=a4.PACKAGE):
    import xml.etree.ElementTree as E
    root = E.Element("hierarchy")
    E.SubElement(root, "node", text=text, package=package, bounds="[0,0][100,50]")
    return E.tostring(root, encoding="unicode")


class FakeDevice:
    def __init__(self, text="Welcome", package=a4.PACKAGE):
        self.xml = xml(text, package)
        self.calls = []
        self.qemu = "1"
        self.dump_success = True
        self.fail_restore_wifi = False
        self.night_setting = "2"

    def shell(self, *command):
        self.calls.append(command)
        if command == ("getprop", "ro.kernel.qemu"):
            return self.qemu
        if command == ("getprop", "sys.boot_completed"):
            return "1"
        if command == ("getprop", "ro.build.version.sdk"):
            return "35"
        if command == ("dumpsys", "package", a4.PACKAGE):
            return "versionCode=13"
        if command[:3] == ("cmd", "locale", "get-app-locales"):
            return "Locales for application for user 0 are [vi]"
        if command[:2] == ("settings", "get"):
            return {"ui_night_mode": self.night_setting, "wifi_on": "0", "mobile_data": "1",
                    "user_rotation": "1", "accelerometer_rotation": "0"}[command[3]]
        if command == ("cmd", "uimode", "night"):
            return "Night mode: auto"
        if command[0] == "ping":
            return "1 packets transmitted, 1 received"
        if command[0] == "uiautomator":
            return "UI hierchary dumped to: /sdcard/native-a4-smoke.xml" if self.dump_success else "ERROR: null root"
        if command[0] == "cat":
            return self.xml
        if self.fail_restore_wifi and command == ("svc", "wifi", "disable"):
            raise RuntimeError("restore fixture")
        return ""

    def png(self, path):
        path.write_bytes(b"fixture screenshot")


class OneCheck(a4.Smoke):
    required_checks = {"one"}

    def exercise(self):
        self.capture("one", "Welcome")


class PartialFailure(OneCheck):
    required_checks = {"one", "two"}

    def exercise(self):
        super().exercise()
        raise AssertionError("application regression")


class SmokeTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.out = Path(self.temp.name) / "evidence"

    def suite(self, device=None, kind=OneCheck):
        return kind(device or FakeDevice(), self.out, wait_seconds=0.01)

    def test_other_application_label_cannot_pass_a_native_check(self):
        device = FakeDevice("Welcome", "com.android.settings")
        suite = self.suite(device)
        self.assertEqual(suite.run(), 1)
        self.assertEqual(suite.report["status"], "FAIL")
        self.assertEqual(suite.report["checks"], [])

    def test_failed_dump_never_reads_stale_xml(self):
        device = FakeDevice()
        device.dump_success = False
        suite = self.suite(device)
        self.assertEqual(suite.run(), 1)
        self.assertFalse(any(c[0] == "cat" for c in device.calls))
        self.assertEqual(suite.report["checks"], [])

    def test_system_anr_blocks_without_clicking_or_disguising_as_application_success(self):
        device = FakeDevice("System UI isn't responding", "android")
        suite = self.suite(device)
        self.assertEqual(suite.run(), 3)
        self.assertEqual(suite.report["status"], "BLOCKED")
        self.assertIn("SYSTEM_ANR", suite.report["reason"])
        self.assertTrue((self.out / "anr.xml").exists())
        self.assertFalse(any(c[:2] == ("input", "tap") for c in device.calls))

    def test_application_anr_is_failure_not_environment_block(self):
        suite = self.suite(FakeDevice("Application isn't responding", "android"))
        self.assertEqual(suite.run(), 1)
        self.assertIn("APPLICATION_ANR", suite.report["reason"])

    def test_partial_checks_do_not_certify_the_whole_suite(self):
        suite = self.suite(kind=PartialFailure)
        self.assertEqual(suite.run(), 1)
        self.assertEqual(len(suite.report["checks"]), 1)
        self.assertIn("application regression", suite.report["reason"])

    def test_cleanup_failure_cannot_turn_successful_checks_into_overall_pass(self):
        device = FakeDevice()
        device.fail_restore_wifi = True
        suite = self.suite(device)
        self.assertEqual(suite.run(), 1)
        self.assertEqual(suite.report["reason"], "CLEANUP_FAILED")
        self.assertEqual(suite.report["cleanupErrors"], ["wifi"])
        self.assertIn(("svc", "data", "enable"), device.calls)
        self.assertIn(("cmd", "locale", "set-app-locales", a4.PACKAGE, "--locales", "vi"), device.calls)

    def test_original_settings_are_restored_not_forced_to_old_defaults(self):
        device = FakeDevice()
        suite = self.suite(device)
        self.assertEqual(suite.run(), 0)
        for command in [("svc", "wifi", "disable"), ("svc", "data", "enable"),
                        ("cmd", "uimode", "night", "yes"),
                        ("settings", "put", "system", "user_rotation", "1"),
                        ("settings", "put", "system", "accelerometer_rotation", "0")]:
            self.assertIn(command, device.calls)

    def test_unset_night_setting_is_restored_as_unset(self):
        device = FakeDevice()
        device.night_setting = "null"
        suite = self.suite(device)
        self.assertEqual(suite.run(), 0)
        self.assertIn(("cmd", "uimode", "night", "auto"), device.calls)
        self.assertIn(("settings", "delete", "secure", "ui_night_mode"), device.calls)

    def test_physical_device_is_rejected_before_any_setting_change(self):
        device = FakeDevice()
        device.qemu = "0"
        suite = self.suite(device)
        self.assertEqual(suite.run(), 3)
        self.assertEqual(device.calls, [("getprop", "ro.kernel.qemu")])
        self.assertIsNone(suite.original)

    def test_existing_evidence_cannot_be_overwritten_or_touch_device(self):
        device = FakeDevice()
        self.out.mkdir()
        suite = self.suite(device)
        with self.assertRaises(ValueError):
            suite.run()
        self.assertEqual(device.calls, [])


if __name__ == "__main__":
    unittest.main()
