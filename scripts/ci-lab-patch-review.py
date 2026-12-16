#!/usr/bin/env python3
"""Review the exact signed-image snapshot and approved offline role bundle."""
import argparse
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import tempfile

spec = importlib.util.spec_from_file_location("bundle", Path(__file__).with_name("ci-lab-dependency-bundle.py"))
bundle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bundle)
check = bundle.check

UBUNTU_SIGNER = "F6ECB3762474EDA9D21B7022871920D1991BC93C"
UBUNTU_KEYRING = "/usr/share/keyrings/ubuntu-archive-keyring.gpg"
MAX_BASE_IMAGE_AGE = timedelta(days=90)
FAMILIES = ({"libc6", "libc-bin"}, {"systemd", "udev", "libsystemd0", "libudev1"})
REVIEW_REQUIRED = set.union(*FAMILIES, {"libelf1t64", "libexpat1", "libglib2.0-0t64", "liblzma5", "libnss3",
                                        "libpcre2-8-0", "libsqlite3-0", "zlib1g"})
SHA = re.compile(r"[a-f0-9]{64}")
PACKAGE = re.compile(r"[a-z0-9][a-z0-9+.-]+")
VERSION = re.compile(r"[A-Za-z0-9.+:~_-]+")


def timestamp(value):
    check(isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", value),
          "ldr_patch_timestamp")
    return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def versions(status, expected_digest):
    with bundle.regular(status, 4 * 1024**2) as (stream, size):
        raw = stream.read(size + 1)
    check(len(raw) == size and hashlib.sha256(raw).hexdigest() == expected_digest, "ldr_patch_status_digest")
    installed = {}
    for row in bundle.upstream.parse_index(raw.decode("utf8")):
        if row.get("Status") != "install ok installed":
            continue
        name, version = row["Package"], row["Version"]
        check(PACKAGE.fullmatch(name) and VERSION.fullmatch(version) and name not in installed, "ldr_patch_status_package")
        installed[name] = version
    return installed


def verify_security_metadata(path, expected, published, now):
    with bundle.regular(path, 1024**2) as (stream, size):
        raw = stream.read(size + 1)
    check(len(raw) == size and hashlib.sha256(raw).hexdigest() == expected, "ldr_patch_metadata_digest")
    with tempfile.TemporaryDirectory(prefix="ldr-patch-") as temporary:
        source, verified = Path(temporary) / "InRelease", Path(temporary) / "Release"
        source.write_bytes(raw)
        result = subprocess.check_output(["gpgv", "--status-fd", "1", "--keyring", UBUNTU_KEYRING,
                                          "--output", str(verified), str(source)], text=True,
                                         stderr=subprocess.DEVNULL, timeout=15)
        bundle.upstream.require_signer(result, UBUNTU_SIGNER)
        text = verified.read_text()
    check(re.findall(r"^Suite: (.+)$", text, re.M) == ["noble-security"]
          and re.findall(r"^Codename: (.+)$", text, re.M) == ["noble"], "ldr_patch_security_pocket")
    date = re.findall(r"^Date: (.+)$", text, re.M)
    expiry = re.findall(r"^Valid-Until: (.+)$", text, re.M)
    check(len(date) == 1 and parsedate_to_datetime(date[0]) == published and len(expiry) <= 1,
          "ldr_patch_metadata_date")
    if expiry:
        valid_until = parsedate_to_datetime(expiry[0])
        check(valid_until.tzinfo is not None and now <= valid_until, "ldr_patch_metadata_expired")


def review(review_path, review_sha, status, security_inrelease, source_sha, role, release, image, receipt_sha, bundle_receipt, now=None):
    decision = bundle.read_pinned(review_path, review_sha)
    identity = {"schema": 1, "repositoryId": bundle.REPO, "sourceSha": source_sha, "role": role, "imageRelease": release,
                "baseImageSha256": image, "statusSha256": bundle_receipt["statusSha256"], "bundleReceiptSha256": receipt_sha}
    check(set(decision) == set(identity) | {"decision", "reviewedAt", "expiresAt", "securityPublishedAt",
                                          "securityReleaseSha256", "signerFingerprint", "advisories", "minimumVersions"}
          and all(decision[key] == value for key, value in identity.items())
          and role in ("ui", "full-ci") and decision["decision"] == "approved-for-offline-rehearsal",
          "ldr_patch_identity")
    now = now or datetime.now(timezone.utc)
    checked_at, expires, published = [timestamp(decision[key]) for key in ("reviewedAt", "expiresAt", "securityPublishedAt")]
    released = datetime.strptime(release, "%Y%m%d").replace(tzinfo=timezone.utc)
    check(released <= checked_at <= now < expires and now - released <= MAX_BASE_IMAGE_AGE
          and published <= checked_at and now - published <= timedelta(days=14)
          and expires - checked_at <= timedelta(days=14), "ldr_patch_stale")
    check(decision["signerFingerprint"] == UBUNTU_SIGNER and SHA.fullmatch(decision["securityReleaseSha256"])
          and isinstance(decision["advisories"], list) and 0 < len(decision["advisories"]) <= 50
          and all(isinstance(ref, str) and re.fullmatch(r"https://ubuntu\.com/security/notices/USN-\d+-\d+", ref)
                  for ref in decision["advisories"]), "ldr_patch_provenance")
    verify_security_metadata(security_inrelease, decision["securityReleaseSha256"], published, now)
    pinned = decision["minimumVersions"]
    check(isinstance(pinned, dict) and REVIEW_REQUIRED <= pinned.keys() and len(pinned) <= 100, "ldr_patch_required_floors")
    actual = versions(status, identity["statusSha256"])
    for name, minimum in pinned.items():
        check(isinstance(name, str) and PACKAGE.fullmatch(name) and isinstance(minimum, str)
              and VERSION.fullmatch(minimum) and name in actual, "ldr_patch_floor")
        compared = subprocess.run(["dpkg", "--compare-versions", actual[name], "ge", minimum],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4)
        check(compared.returncode == 0, "ldr_patch_version_below_floor")
    check(all(len({actual[name] for name in family}) == 1 for family in FAMILIES), "ldr_patch_incoherent_family")
    return {"status": "owner-pinned-patch-review-validated", **identity, "reviewSha256": review_sha,
            "installedVersions": {name: actual[name] for name in sorted(pinned)},
            "independentSecurityCertification": False, "readinessAuthorized": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("review", "review-sha256", "status", "security-inrelease", "source-sha", "role", "release", "image-dir",
                 "image-sha256", "bundle", "bundle-receipt-sha256"):
        parser.add_argument("--" + name, required=True)
    a = parser.parse_args()
    try:
        bundle.sibling("ci-lab-guest-probe").signed_image(Path(a.image_dir), a.release, a.image_sha256)
        receipt = bundle.verify(Path(a.bundle), a.bundle_receipt_sha256, a.source_sha, a.role, a.image_sha256)
        result = review(Path(a.review), a.review_sha256, Path(a.status), Path(a.security_inrelease), a.source_sha, a.role, a.release,
                        a.image_sha256, a.bundle_receipt_sha256, receipt)
        print(json.dumps(result))
        return 0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print(json.dumps({"status": "blocked", "code": str(error) if re.fullmatch(r"ldr_[a-z_]+", str(error))
                          else "ldr_patch_review_failed", "readinessAuthorized": False}))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
