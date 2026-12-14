"""Phase 14: synthetic Mongo/Redis logical fingerprints; offline-only, no Docker/VPS."""
from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import backup_rehearsal as br  # noqa: E402


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class BackupRehearsalTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="qit-phase14-restore-")
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.folder = self.base / "fixture"
        self.folder.mkdir(mode=0o700)
        self.commit = "a" * 40
        self.domain = "lab14.example.test"
        self.project = "ismd5-dr-" + "b" * 12
        mongo_file = b"synthetic-not-an-actual-mongodump-archive\n" * 8
        redis_file = b"REDIS0009" + b"synthetic-not-real-data" * 8
        (self.folder / "mongo.archive.gz").write_bytes(mongo_file)
        (self.folder / "redis.rdb").write_bytes(redis_file)
        source_vol = {k: sha(("source/" + k).encode()) for k in br.VOLUME_KEYS}
        dest_vol = {k: sha(("target/" + k).encode()) for k in br.VOLUME_KEYS}
        contents = {
            "mongo": {"database": "ismd5", "collections": {
                "qit_dr_sentinel": {"count": 1, "sha256": sha(b"mongo sentinel")},
                "events": {"count": 12, "sha256": sha(b"mongo documents")}},
                "totalDocuments": 13, "datasetDigest": sha(b"mongo overall")},
            "redis": {"database": 0, "keys": 4, "datasetDigest": sha(b"redis overall"), "sentinelPresent": True}
        }
        self.snapshots = {}
        for role, fname in br.SNAPSHOTS.items():
            packet = {"schemaVersion": 1, "kind": "ismd5-dr-logical-fingerprint-v1",
                      "commit": self.commit, "domain": self.domain,
                      "role": "target" if role == "restored" else "source",
                      **copy.deepcopy(contents),
                      "volumeIds": dest_vol if role == "restored" else source_vol}
            self.snapshots[role] = packet
            (self.folder / fname).write_bytes(br.canonical(packet))
        self.manifest = {
            "schemaVersion": 1, "kind": br.KIND, "repository": br.REPO,
            "commit": self.commit, "domain": self.domain,
            "sourceProject": br.PROJECT, "restoreProject": self.project,
            "labMarkerVerified": True, "fleetResourcesDetected": False,
            "sourceVolumes": {k: br.PROJECT + "_" + k for k in br.VOLUME_KEYS},
            "restoreVolumes": {k: self.project + "_" + k for k in br.VOLUME_KEYS},
            "archives": {k: {"file": fname, "bytes": len((self.folder / fname).read_bytes()),
                             "sha256": sha((self.folder / fname).read_bytes())} for k, fname in br.BACKUPS.items()},
            "snapshots": {k: {"file": fname, "sha256": sha((self.folder / fname).read_bytes())}
                          for k, fname in br.SNAPSHOTS.items()},
            "restoreAssertions": {"restoreTargetWasEmpty": True, "noPublishedPorts": True,
                                  "separateDockerNetwork": True, "sourceContainersNotRestarted": True,
                                  "sourceVolumesNotRemoved": True, "rollbackRetainedAllVolumes": True,
                                  "mongoRestoreExitCode": 0, "redisRestoreExitCode": 0,
                                  "backupFromQuiescedFixture": True},
            "productionCertified": False}
        self.write_manifest()

    def write_manifest(self):
        (self.folder / "rehearsal.json").write_bytes(br.canonical(self.manifest))
        self.pin = sha((self.folder / "rehearsal.json").read_bytes())

    def rewrite_snapshot(self, key):
        path = self.folder / br.SNAPSHOTS[key]
        path.write_bytes(br.canonical(self.snapshots[key]))
        self.manifest["snapshots"][key]["sha256"] = sha(path.read_bytes())
        self.write_manifest()

    def approve(self):
        self.write_manifest()

    def result(self):
        return br.audit(self.folder, self.commit, self.domain, self.pin)

    def denied(self):
        with self.assertRaises(br.RehearsalError):
            self.result()

    def test_plan_only_no_host_operations(self):
        d = br.plan(self.commit, self.domain)
        self.assertFalse(d["productionCertified"])
        self.assertTrue(d["neverRestoreToSource"])
        self.assertEqual(d["sourceProject"], br.PROJECT)

    def test_consistent_synthetic_evidence_never_certifies_live_restore(self):
        result = self.result()
        self.assertEqual(result["status"], "offline-evidence-consistent-pending-independent-review")
        self.assertTrue(result["backupSha256Verified"])
        self.assertFalse(result["restoreExecutedByThisTool"])
        self.assertFalse(result["productionCertified"])
        self.assertTrue(result["operatorAssertionsNotLiveProof"])

    def test_different_manifest_pin(self):
        self.pin = "f" * 64
        self.denied()

    def test_original_owner_backup_keeps_its_identity_and_checksum_gate(self):
        self.manifest["repository"] = "previous-team/widget"
        self.approve()
        self.assertTrue(self.result()["backupSha256Verified"])
        self.assertEqual(self.manifest["repository"], "previous-team/widget")
        (self.folder / "redis.rdb").write_bytes(b"changed")
        self.denied()

    def test_bad_manifest_commit(self):
        self.manifest["commit"] = "f" * 40
        self.approve()
        self.denied()

    def test_bad_manifest_domain(self):
        self.manifest["domain"] = "production.example.com"
        self.approve()
        self.denied()

    def test_wrong_source_project(self):
        self.manifest["sourceProject"] = "ismd5-fleet"
        self.approve()
        self.denied()

    def test_restore_project_same_as_source_rejected(self):
        self.manifest["restoreProject"] = br.PROJECT
        self.approve()
        self.denied()

    def test_restore_volume_overlaps_source(self):
        self.manifest["restoreVolumes"]["mongo_data"] = br.PROJECT + "_mongo_data"
        self.approve()
        self.denied()

    def test_duplicate_volume_identity_within_source(self):
        self.snapshots["before"]["volumeIds"]["redis_data"] = self.snapshots["before"]["volumeIds"]["mongo_data"]
        self.rewrite_snapshot("before")
        self.denied()

    def test_duplicate_volume_identity_across_source_and_restore(self):
        self.snapshots["restored"]["volumeIds"]["mongo_data"] = self.snapshots["before"]["volumeIds"]["mongo_data"]
        self.rewrite_snapshot("restored")
        self.denied()

    def test_source_volume_changed(self):
        self.snapshots["after"]["volumeIds"]["mongo_data"] = sha(b"replaced-volume")
        self.rewrite_snapshot("after")
        self.denied()

    def test_source_data_changed_after_rehearsal(self):
        self.snapshots["after"]["mongo"]["datasetDigest"] = sha(b"changed source")
        self.rewrite_snapshot("after")
        self.denied()

    def test_restored_mongo_digest_mismatch(self):
        self.snapshots["restored"]["mongo"]["datasetDigest"] = sha(b"wrong restore")
        self.rewrite_snapshot("restored")
        self.denied()

    def test_restored_mongo_collection_count_mismatch(self):
        self.snapshots["restored"]["mongo"]["collections"]["events"]["count"] = 11
        self.snapshots["restored"]["mongo"]["totalDocuments"] = 12
        self.rewrite_snapshot("restored")
        self.denied()

    def test_restored_redis_digest_mismatch(self):
        self.snapshots["restored"]["redis"]["datasetDigest"] = sha(b"wrong redis")
        self.rewrite_snapshot("restored")
        self.denied()

    def test_redis_sentinel_missing(self):
        self.snapshots["restored"]["redis"]["sentinelPresent"] = False
        self.rewrite_snapshot("restored")
        self.denied()

    def test_mongo_sentinel_missing(self):
        self.snapshots["restored"]["mongo"]["collections"].pop("qit_dr_sentinel")
        self.snapshots["restored"]["mongo"]["totalDocuments"] = 12
        self.rewrite_snapshot("restored")
        self.denied()

    def test_bad_redis_rdb_magic_even_with_pinned_digest(self):
        data = b"NOTRDB0000" + b"other" * 10
        (self.folder / "redis.rdb").write_bytes(data)
        self.manifest["archives"]["redis"].update(sha256=sha(data), bytes=len(data))
        self.approve()
        self.denied()

    def test_modified_mongo_archive(self):
        (self.folder / "mongo.archive.gz").write_bytes(b"attacker-modified-archive-payload" * 2)
        self.denied()

    def test_modified_redis_archive(self):
        (self.folder / "redis.rdb").write_bytes(b"REDIS0009modified-data" * 10)
        self.denied()

    def test_missing_archive(self):
        (self.folder / "mongo.archive.gz").unlink()
        self.denied()

    def test_unexpected_file(self):
        (self.folder / "private-key.pem").write_text("not allowed")
        self.denied()

    def test_symlink_in_folder(self):
        source = self.folder / "source-before.json"
        data = source.read_bytes()
        source.unlink()
        target = self.base / "outside.json"
        target.write_bytes(data)
        source.symlink_to(target)
        self.denied()

    def test_world_writable_evidence(self):
        p = self.folder / "rehearsal.json"
        p.chmod(0o666)
        self.addCleanup(lambda: p.chmod(0o600))
        self.denied()

    def test_fleet_detected(self):
        self.manifest["fleetResourcesDetected"] = True
        self.approve()
        self.denied()

    def test_lab_marker_not_confirmed(self):
        self.manifest["labMarkerVerified"] = False
        self.approve()
        self.denied()

    def test_no_public_network_is_mandatory(self):
        self.manifest["restoreAssertions"]["noPublishedPorts"] = False
        self.approve()
        self.denied()

    def test_mongo_restore_exit_must_be_zero(self):
        self.manifest["restoreAssertions"]["mongoRestoreExitCode"] = 4
        self.approve()
        self.denied()

    def test_redis_restore_exit_must_be_zero(self):
        self.manifest["restoreAssertions"]["redisRestoreExitCode"] = 1
        self.approve()
        self.denied()

    def test_rollback_must_retain_volumes(self):
        self.manifest["restoreAssertions"]["rollbackRetainedAllVolumes"] = False
        self.approve()
        self.denied()

    def test_source_must_not_restart(self):
        self.manifest["restoreAssertions"]["sourceContainersNotRestarted"] = False
        self.approve()
        self.denied()

    def test_required_maintenance_snapshot_window(self):
        self.manifest["restoreAssertions"]["backupFromQuiescedFixture"] = False
        self.approve()
        self.denied()

    def test_noncanonical_manifest(self):
        (self.folder / "rehearsal.json").write_text(json.dumps(self.manifest, indent=2))
        self.pin = sha((self.folder / "rehearsal.json").read_bytes())
        self.denied()

    def test_extra_manifest_key(self):
        self.manifest["secret"] = "abc"
        self.approve()
        self.denied()

    def test_bad_source_collection_hash(self):
        self.snapshots["before"]["mongo"]["collections"]["events"]["sha256"] = "not-sha"
        self.rewrite_snapshot("before")
        self.denied()

    def test_manifest_snapshot_sha_replaced(self):
        self.manifest["snapshots"]["before"]["sha256"] = "f" * 64
        self.approve()
        self.denied()

    def test_plan_rejects_invalid_commit_domain(self):
        for sha, dom in (("foo", self.domain), (self.commit, "localhost")):
            with self.assertRaises(br.RehearsalError):
                br.plan(sha, dom)

    def test_cli_plan_no_mutation(self):
        p = subprocess.run([sys.executable, str(Path(br.__file__)), "--plan", "--commit", self.commit,
                            "--domain", self.domain, "--json"], capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertFalse(json.loads(p.stdout)["readyToDeploy"])

    def test_cli_receipt_exclusive_no_overwrite(self):
        receipt = self.base / "audit-receipt.json"
        br.save_receipt_new(receipt, self.result())
        self.assertEqual(receipt.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(br.RehearsalError):
            br.save_receipt_new(receipt, self.result())

    def test_cli_no_apply_or_prune(self):
        for extra in ("--apply", "--prune", "--delete-volumes", "--restore-to-source"):
            p = subprocess.run([sys.executable, str(Path(br.__file__)), "--plan",
                                "--commit", self.commit, "--domain", self.domain, extra],
                               capture_output=True)
            self.assertNotEqual(p.returncode, 0)


if __name__ == "__main__":
    unittest.main()
