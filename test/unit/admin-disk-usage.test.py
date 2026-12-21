"""Filesystem cases use only a temporary directory, never the host inventory."""
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("usage", Path(__file__).resolve().parents[2] / "scripts/admin-disk-usage.py")
usage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(usage)


class UsageTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.files = self.base / "files"
        self.files.mkdir()
        self.backup = self.base / "backup"
        self.backup.mkdir()
        self.mounts = {"/": ("1", "ext4", "/")}

    def sample(self, **limits):
        roots = [(str(self.backup), "backup"), (str(self.files), "files")]
        return usage.collect(roots, self.mounts, **limits)

    @staticmethod
    def data_disk(sample):
        return next(disk for disk in sample["disks"] if "files" in disk["groups"])

    def test_allocated_blocks_and_duplicate_links_across_groups(self):
        before = self.data_disk(self.sample())
        payload = self.backup / "a"
        size = 2**30 if os.environ.get("DISK_USAGE_GIB_TEST") == "1" else 2**20
        with payload.open("wb") as stream:
            os.posix_fallocate(stream.fileno(), 0, size)
        os.link(payload, self.files / "second")
        os.link(payload, self.backup / "third")
        after = self.data_disk(self.sample())
        allocated = payload.stat().st_blocks * 512
        # Extents may use additional metadata blocks. Compare measured blocks
        # against du, and compare the logical length independently.
        reference = int(subprocess.check_output(["du", "-B1", "--", payload]).split()[0])
        self.assertEqual(allocated, reference)
        self.assertGreaterEqual(allocated, size)
        self.assertEqual(after["groups"]["backup"]["logical"], size)
        self.assertEqual(before["scope"], after["scope"])
        self.assertEqual(after["groups"]["backup"]["allocated"], allocated)
        self.assertEqual(after["groups"]["files"]["allocated"], 0)
        self.assertEqual(after["other"] + allocated, after["used"])
        self.assertTrue(payload.exists())
        print("verified unique allocated bytes", allocated)

    def test_sparse_files_and_no_file_names(self):
        with (self.files / "private.file").open("wb") as stream:
            stream.truncate(16 * 1024 * 1024)
        sample = self.sample()
        row = self.data_disk(sample)["groups"]["files"]
        self.assertGreater(row["logical"], row["allocated"])
        self.assertNotIn("private.file", str(sample))
        self.assertNotIn(str(self.base), str(sample))

    def test_no_symlink_or_mount_traversal(self):
        outside = self.base / "outside"
        outside.mkdir()
        (outside / "secret").write_bytes(b"x" * 4096)
        (self.files / "link").symlink_to(outside)
        (self.files / "folder").mkdir()
        (self.files / "folder" / "hidden").write_bytes(b"x" * 4096)
        self.mounts[str(self.files / "folder")] = ("2", "ext4", "/")
        row = self.data_disk(self.sample())["groups"]["files"]
        self.assertEqual(row["logical"], 0)
        self.assertTrue(row["partial"])
        with self.assertRaises(OSError):
            usage.open_root(str(self.files / "link" / "sub"), self.mounts)

    def test_unsupported_and_bind_mounts_are_not_scanned(self):
        for fields in [("2", "nfs", "/"), ("3", "ext4", "/another")]:
            self.mounts[str(self.backup)] = fields
            result = self.sample()
            self.assertEqual(result["missing"], ["backup"])
            self.assertNotIn("backup", self.data_disk(result)["groups"])
            self.assertTrue(self.data_disk(result)["partial"])

    def test_permission_denied_and_budget_never_imply_an_empty_complete_folder(self):
        (self.files / "one").touch()
        (self.files / "two").touch()
        with mock.patch.object(usage.os, "scandir", side_effect=PermissionError()):
            self.assertTrue(self.data_disk(self.sample())["groups"]["files"]["partial"])
        for kw in [dict(limit=1), dict(seconds=0)]:
            sample = self.sample(**kw)
            self.assertTrue(self.data_disk(sample)["groups"]["files"]["partial"])
            self.assertLessEqual(sample["entries"], 1)
        self.assertEqual(len(list(self.files.iterdir())), 2)

    def test_reject_input_paths_and_unclassified_volume_types(self):
        for invalid in [{"../bad": "files"}, {"/etc": "backup"}, {"x": "unknown"}, ["bad"]]:
            with self.assertRaises(ValueError):
                usage.roots_for(invalid)
        self.assertIn(("/var/lib/docker/volumes/test_data/_data", "files"),
                      usage.roots_for({"test_data": "files"}))

    def test_nested_root_excluded_from_parent(self):
        nested = self.files / "nested"
        nested.mkdir()
        (nested / "a").write_bytes(b"test")
        rows = usage.collect([(str(nested), "backup"), (str(self.files), "files")], self.mounts)
        self.assertEqual(self.data_disk(rows)["groups"]["files"]["logical"], 0)
        self.assertEqual(self.data_disk(rows)["groups"]["backup"]["logical"], 4)


if __name__ == "__main__":
    unittest.main()
