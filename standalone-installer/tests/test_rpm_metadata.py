"""Real gzip/zstd metadata decoding; no package installation or host-service changes."""

import base64
import gzip
import hashlib
from pathlib import Path
import stat
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import install_session as session

XML = b'<metadata xmlns="http://linux.duke.edu/metadata/common"><package><name>docker-ce</name><arch>x86_64</arch><version epoch="3" ver="29.2.0" rel="1.el9"/></package><package><name>docker-ce</name><arch>aarch64</arch><version epoch="3" ver="99.0.0" rel="1.el9"/></package><package><name>docker-ce</name><arch>x86_64</arch><version epoch="3" ver="28.9.0" rel="1.el9"/></package></metadata>'
ZSTD = base64.b64decode(
    "KLUv/WB/AM0EAAJJHRtwJXaALdPIfqAKSYnT/7MlIr6LiHhpTRSowhAKrTEsQs6tWJH7FWhyL48OSywiNMlnjg40tRWTPzAeinymuQkFQGE0qi3pzf0rIB9Zkal/Dlt9gCPLk1YK43txMS/s95GFbbPAwzEXkjmbJgW61xyfznz+6wwAUqsAwEyreUBBojYGyliPDSFYGnwMVcI8tZntPb3qCQ=="
)
REPORT = {"host": {"packageManager": "dnf"}}


def index(relative, payload, algorithm="sha256", digest=None):
    digest = hashlib.new(algorithm, payload).hexdigest() if digest is None else digest
    return (
        '<repomd xmlns="http://linux.duke.edu/metadata/repo"><data type="primary">'
        '<location href="'
        + relative
        + '"/><checksum type="'
        + algorithm
        + '">'
        + digest
        + "</checksum></data></repomd>"
    ).encode()


class RPMMetadataTest(unittest.TestCase):
    def test_official_zstd_shape_selects_latest_x86_stable_engine(self):
        relative = "repodata/" + hashlib.sha256(ZSTD).hexdigest() + "-primary.xml.zst"
        with patch.object(session, "get_https", side_effect=[index(relative, ZSTD), ZSTD]) as get:
            self.assertEqual(session.docker_version(REPORT), "3:29.2.0-1.el9")
        self.assertTrue(
            get.call_args_list[1]
            .args[0]
            .startswith("https://download.docker.com/linux/centos/9/x86_64/stable/repodata/")
        )

    def test_legacy_gzip_metadata_remains_supported(self):
        data = gzip.compress(XML)
        with patch.object(session, "get_https", side_effect=[index("repodata/primary.xml.gz", data), data]):
            self.assertEqual(session.docker_version(REPORT), "3:29.2.0-1.el9")

    def paired_catalog(self, packages):
        xml = (
            '<metadata xmlns="http://linux.duke.edu/metadata/common">'
            + "".join(
                "<package><name>"
                + name
                + "</name><arch>"
                + arch
                + '</arch><version epoch="'
                + epoch
                + '" ver="'
                + version
                + '" rel="'
                + release
                + '"/></package>'
                for name, arch, epoch, version, release in packages
            )
            + "</metadata>"
        )
        compressed = gzip.compress(xml.encode())
        return [index("repodata/primary.xml.gz", compressed), compressed]

    def test_engine_and_cli_keep_their_own_rpm_epochs(self):
        data = self.paired_catalog(
            [
                ("docker-ce", "x86_64", "3", "29.9.3", "1.el9"),
                ("docker-ce-cli", "x86_64", "1", "29.9.3", "1.el9"),
                ("docker-ce-cli", "aarch64", "9", "29.9.3", "1.el9"),
            ]
        )
        with patch.object(session, "get_https", side_effect=data) as get:
            self.assertEqual(session.docker_package_versions(REPORT), ("3:29.9.3-1.el9", "1:29.9.3-1.el9"))
        self.assertEqual(get.call_count, 2)  # One checksum-verified catalog for both packages.

    def test_only_complete_matching_rpm_pair_is_selected(self):
        data = self.paired_catalog(
            [
                ("docker-ce", "x86_64", "3", "30.0.0", "1.el9"),
                ("docker-ce", "x86_64", "3", "29.9.3", "1.el9"),
                ("docker-ce-cli", "x86_64", "1", "29.9.3", "1.el9"),
                ("docker-ce-cli", "x86_64", "1", "30.0.0", "2.el9"),
            ]
        )
        with patch.object(session, "get_https", side_effect=data):
            self.assertEqual(session.docker_package_versions(REPORT), ("3:29.9.3-1.el9", "1:29.9.3-1.el9"))

    def test_missing_cli_or_wrong_release_or_architecture_blocks(self):
        engine = ("docker-ce", "x86_64", "3", "29.9.3", "1.el9")
        for client in (
            [],
            [("docker-ce-cli", "x86_64", "1", "29.9.3", "2.el9")],
            [("docker-ce-cli", "aarch64", "1", "29.9.3", "1.el9")],
        ):
            with self.subTest(client=client), patch.object(
                session, "get_https", side_effect=self.paired_catalog([engine, *client])
            ), self.assertRaisesRegex(session.SessionError, "matching stable"):
                session.docker_package_versions(REPORT)

    def test_both_codecs_decode_the_exact_xml(self):
        for name, value in [
            ("repodata/primary.xml.gz", gzip.compress(XML)),
            ("repodata/primary.xml.zst", ZSTD),
        ]:
            with self.subTest(name=name):
                self.assertEqual(session.rpm_metadata(value, name), XML)

    def test_both_codecs_keep_the_expanded_size_bound(self):
        for name, value in [
            ("repodata/primary.xml.gz", gzip.compress(XML)),
            ("repodata/primary.xml.zst", ZSTD),
        ]:
            with self.subTest(name=name), self.assertRaises(session.SessionError):
                session.rpm_metadata(value, name, limit=32)

    def test_truncated_or_corrupt_frames_are_rejected(self):
        for name, value in [
            ("primary.xml.gz", gzip.compress(XML)[:-6]),
            ("primary.xml.zst", ZSTD[:-6]),
            ("primary.xml.gz", b"invalid"),
            ("primary.xml.zst", b"invalid"),
        ]:
            with self.subTest(name=name, payload=value), self.assertRaises(session.SessionError):
                session.rpm_metadata(value, name)

    def test_compressed_checksum_is_verified_before_decoding(self):
        with patch.object(
            session, "get_https", side_effect=[index("repodata/primary.xml.zst", ZSTD), ZSTD + b"corrupt"]
        ), patch.object(session, "rpm_metadata") as decode:
            with self.assertRaisesRegex(session.SessionError, "checksum mismatch"):
                session.docker_version(REPORT)
        decode.assert_not_called()

    def test_sha512_repository_checksum_is_supported(self):
        with patch.object(
            session, "get_https", side_effect=[index("repodata/primary.xml.zst", ZSTD, "sha512"), ZSTD]
        ):
            self.assertEqual(session.docker_version(REPORT), "3:29.2.0-1.el9")

    def test_external_paths_and_unsupported_compression_stop_before_download(self):
        for relative in (
            "https://evil.example/primary.xml.zst",
            "../primary.xml.zst",
            "repodata/../primary.xml.zst",
            "repodata/primary.xml.zst?redirect=1",
            "repodata/primary.xml.xz",
            "repodata/primary.xml.zst#fragment",
        ):
            with self.subTest(relative=relative), patch.object(
                session, "get_https", return_value=index(relative, ZSTD)
            ) as get:
                with self.assertRaises(session.SessionError):
                    session.docker_version(REPORT)
                self.assertEqual(get.call_count, 1)

    def test_missing_or_unapproved_checksum_is_rejected(self):
        values = [
            b'<repomd xmlns="http://linux.duke.edu/metadata/repo"><data type="primary"><location href="repodata/p.xml.zst"/></data></repomd>',
            index("repodata/primary.xml.zst", ZSTD, "md5"),
            index("repodata/primary.xml.zst", ZSTD, digest="malformed"),
        ]
        for value in values:
            with self.subTest(value=value), patch.object(session, "get_https", return_value=value) as get:
                with self.assertRaises(session.SessionError):
                    session.docker_version(REPORT)
                self.assertEqual(get.call_count, 1)

    def test_untrusted_system_library_is_not_loaded(self):
        with patch.object(
            Path, "stat", return_value=SimpleNamespace(st_uid=1234, st_mode=stat.S_IFREG | 0o644)
        ), patch.object(session.ctypes, "CDLL") as load:
            with self.assertRaisesRegex(session.SessionError, "Untrusted"):
                session.rpm_metadata(ZSTD, "primary.xml.zst")
        load.assert_not_called()

    def test_library_errors_do_not_disclose_raw_details(self):
        with patch.object(session.ctypes, "CDLL", side_effect=OSError("private-loader-detail")):
            with self.assertRaises(session.SessionError) as error:
                session.rpm_metadata(ZSTD, "primary.xml.zst")
        self.assertNotIn("private-loader-detail", str(error.exception))


if __name__ == "__main__":
    unittest.main()
