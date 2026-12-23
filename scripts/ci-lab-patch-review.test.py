from datetime import datetime, timedelta, timezone
from contextlib import redirect_stdout
import importlib.util
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("review", Path(__file__).with_name("ci-lab-patch-review.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
NOW = datetime(2026, 11, 27, 8, tzinfo=timezone.utc)
SOURCE, IMAGE, BUNDLE = "a" * 40, "b" * 64, "c" * 64


class PatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.status, self.pathname, self.metadata = (root / n for n in ("status", "review.json", "InRelease"))
        self.metadata.write_bytes(b"test fixture")
        self.active = dict.fromkeys(m.REVIEW_REQUIRED, "1:2.0-1")
        self.dump()
        self.decision = {"schema": 1, "repositoryId": m.bundle.REPO, "sourceSha": SOURCE, "role": "ui",
                         "imageRelease": "20261121", "baseImageSha256": IMAGE, "bundleReceiptSha256": BUNDLE,
                         "reviewedAt": "2026-11-26T01:00:00Z", "expiresAt": "2026-12-02T01:00:00Z",
                         "securityPublishedAt": "2026-11-25T01:00:00Z", "securityReleaseSha256": m.bundle.closure.sha(self.metadata),
                         "signerFingerprint": m.UBUNTU_SIGNER, "decision": "approved-for-offline-rehearsal",
                         "advisories": ["https://ubuntu.com/security/notices/USN-1-1"],
                         "minimumVersions": dict(self.active)}

    def dump(self):
        self.status.write_text("".join(f"Package: {name}\nStatus: install ok installed\nVersion: {version}\n\n"
                                       for name, version in sorted(self.active.items())))

    def check(self, *, expected_role="ui", now=NOW, **changes):
        decision = {**self.decision, **changes, "statusSha256": m.bundle.closure.sha(self.status)}
        self.pathname.write_bytes(m.bundle.payload(decision))
        with patch.object(m, "verify_security_metadata"):
            return m.review(self.pathname, m.bundle.closure.sha(self.pathname), self.status, self.metadata, SOURCE,
                            expected_role, decision["imageRelease"], IMAGE, BUNDLE,
                            {"statusSha256": decision["statusSha256"]}, now)

    def test_valid_review_and_binding(self):
        self.assertFalse(self.check()["readinessAuthorized"])
        for change in ({"role": "full-ci"}, {"sourceSha": "f" * 40}, {"baseImageSha256": "f" * 64},
                       {"bundleReceiptSha256": "f" * 64}):
            with self.assertRaisesRegex(ValueError, "patch_identity"):
                self.check(**change)

    def test_base_image_age_for_ui_and_full_ci(self):
        midnight = NOW.replace(hour=0)
        boundary_release = (midnight - timedelta(days=90)).strftime("%Y%m%d")
        for role in ("ui", "full-ci"):
            with self.subTest(role=role):
                accepted = self.check(expected_role=role, role=role, imageRelease="20261017")
                self.assertFalse(accepted["readinessAuthorized"])
                self.check(expected_role=role, role=role, imageRelease=boundary_release, now=midnight)
                with self.assertRaisesRegex(ValueError, "patch_stale"):
                    self.check(expected_role=role, role=role, imageRelease=boundary_release,
                               now=midnight + timedelta(seconds=1))

    def test_stale_security_metadata_or_review_expiry(self):
        for change in ({"expiresAt": "2026-11-26T02:00:00Z"}, {"expiresAt": "2026-12-11T01:00:00Z"},
                       {"securityPublishedAt": "2026-11-11T01:00:00Z"}, {"reviewedAt": "2026-11-28T01:00:00Z"}):
            with self.assertRaisesRegex(ValueError, "patch_stale"):
                self.check(imageRelease="20261017", **change)

    def test_lower_version_and_split_family_rejected(self):
        self.active["libc6"] = "1:1.2-1"
        self.dump()
        with self.assertRaisesRegex(ValueError, "version_below_floor"):
            self.check()
        self.active["libc6"] = "1:2.0-2"
        self.dump()
        with self.assertRaisesRegex(ValueError, "incoherent_family"):
            self.check()

    def test_key_pin_and_gpg_negative_records(self):
        with self.assertRaisesRegex(ValueError, "patch_provenance"):
            self.check(signerFingerprint="D" * 40)
        valid = "[GNUPG:] VALIDSIG " + m.UBUNTU_SIGNER + " extra"
        m.bundle.upstream.require_signer(valid, m.UBUNTU_SIGNER)
        for tag in ("REVKEYSIG", "EXPKEYSIG", "BADSIG"):
            with self.assertRaisesRegex(ValueError, "upstream_signer"):
                m.bundle.upstream.require_signer(valid + "\n[GNUPG:] " + tag + " details", m.UBUNTU_SIGNER)

    def test_signed_security_suite_date_and_expiry(self):
        def gpg(cmd, **_):
            Path(cmd[cmd.index("--output") + 1]).write_text(
                "Suite: noble-security\nCodename: noble\nDate: Wed, 25 Nov 2026 01:00:00 +0000\n"
                "Valid-Until: Fri, 27 Nov 2026 01:00:00 +0000\n")
            return "[GNUPG:] VALIDSIG " + m.UBUNTU_SIGNER + " extra"
        with patch.object(m.subprocess, "check_output", side_effect=gpg):
            with self.assertRaisesRegex(ValueError, "metadata_expired"):
                m.verify_security_metadata(self.metadata, m.bundle.closure.sha(self.metadata),
                                           m.timestamp("2026-11-25T01:00:00Z"), NOW)

    def test_standalone_review_rejects_unverified_image_before_reviewing_bundle(self):
        args = ["ci-lab-patch-review", "--review", str(self.pathname), "--review-sha256", "d"*64,
                "--status", str(self.status), "--security-inrelease", str(self.metadata),
                "--source-sha", SOURCE, "--role", "ui", "--image-dir", str(self.status.parent),
                "--release", self.decision["imageRelease"], "--image-sha256", IMAGE,
                "--bundle", str(self.status.parent/"bundle"), "--bundle-receipt-sha256", BUNDLE]
        result = io.StringIO()
        with patch.object(sys, "argv", args), patch.object(m.bundle, "sibling") as sibling, \
                patch.object(m.bundle, "verify") as verify, redirect_stdout(result):
            signed_image = sibling.return_value.signed_image
            signed_image.side_effect = ValueError("ldr_image_release_mismatch")
            self.assertEqual(m.main(), 2)
            sibling.assert_called_once_with("ci-lab-guest-probe")
            signed_image.assert_called_once_with(self.status.parent, self.decision["imageRelease"], IMAGE)
            verify.assert_not_called()
        self.assertIn("ldr_image_release_mismatch", result.getvalue())


if __name__ == "__main__":
    unittest.main()
