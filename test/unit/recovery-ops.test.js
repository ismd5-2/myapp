"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const control = require("../../services/backupControl");
const host = require("../../services/tasks/adapters/backupHost");
const preview = require("../../services/backupHostPreview");
const review = require("../../services/tasks/restoreReview");
const portableR2 = require("../../scripts/r2-fresh-recovery.cjs");

test("host timeline maps to one recovery task and excludes arbitrary phase data", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-host-ops-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.mock.method(control, "root", () => root);
  await fs.mkdir(path.join(root, "jobs"));
  const id = "a".repeat(32);
  const createdAt = new Date().toISOString();
  const job = {
    id,
    scope: "full",
    backupId: "2099-01-01T00-00-00-000Z-123456",
    status: "rolled_back",
    createdAt,
    progress: 100,
    timeline: [
      { seq: 1, phase: "runtime-files", at: createdAt },
      { seq: 2, phase: "arbitrary_untrusted", at: createdAt, note: "raw output" },
      { seq: 3, phase: "rollback_runtime_files", at: createdAt }
    ]
  };
  await fs.writeFile(path.join(root, "jobs", id + ".json"), JSON.stringify(job));
  const invalid = "b".repeat(32);
  await fs.writeFile(path.join(root, "jobs", invalid + ".json"), "[");
  const result = await host.scan({ limit: 100, mode: "recent" });
  assert.equal(result.items.length, 1);
  assert.equal(result.invalidRecords, 1);
  assert.equal(result.items[0].sourceId, id);
  assert.equal(result.items[0].kind, "backup.restore.full");
  assert.equal(result.items[0].status, "rolled_back");
  assert.deepEqual(
    result.items[0].timeline.map(item => item.phase),
    ["runtime-files", "rollback_runtime_files"]
  );
  assert.equal((await host.scan({ cursor: invalid, mode: "recent" })).items.length, 0);
});

test("preflight shows host observations only for a fresh matching release and warns on known blockers", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-preview-ops-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const current = "a".repeat(40);
  const target = "b".repeat(40);
  const now = Date.now();
  const at = new Date(now).toISOString();
  const input = {
    controlRoot: root,
    currentSha: current,
    targetSha: target,
    selected: { database: false },
    info: { restorable: false },
    snapshot: { bytes: 100 },
    capacity: { phases: { checkpointSnapshotBytes: 100 } },
    now
  };
  await fs.writeFile(
    path.join(root, "host.json"),
    JSON.stringify({
      at,
      preview: { at, releaseSha: current, snapshotAvailable: 199, releases: [{ sha: target, image: "unsupported" }] }
    })
  );
  const report = await preview.plan(input);
  assert.equal(report.image, "unsupported");
  assert.equal(report.disk, "insufficient");
  assert.equal(report.migration, "unknown");
  assert.deepEqual(report.blockers, ["recovery_target_protocol_unsupported", "recovery_host_space_insufficient"]);
  assert.equal((await preview.plan({ ...input, now: now + 60001 })).coordinator, "unknown");
  assert.equal((await preview.plan({ ...input, currentSha: target })).image, "unknown");
  assert.equal((await preview.plan({ ...input, snapshotAlreadyFrozen: true })).disk, "measured");
  const files = preview.parseManifest("20261125_001_task " + "a".repeat(64));
  assert.equal(preview.compare(files, []), "migration_pending");
  assert.equal(
    preview.compare(files, [{ migrationId: files[0].id, checksum: "b".repeat(64), status: "applied" }]),
    "migration_checksum_drift"
  );
});

test("each required native adapter needs a complete healthy scan after the restore boundary", () => {
  const marker = { lastAttemptAt: new Date(1000) };
  const admin = { role: "admin" };
  const state = id => ({
    _id: id,
    availability: "available",
    activeCompletedAt: new Date(2000),
    recentCompletedAt: new Date(2000)
  });
  const core = state("core-job");
  const cron = state("cron-run");
  assert.equal(review.checklist(marker, [core, cron], admin).canAcknowledge, true);
  assert.equal(
    review.checklist(marker, [core, { ...cron, recentCompletedAt: new Date(1000) }], admin).canAcknowledge,
    false
  );
  assert.equal(review.checklist(marker, [core, { ...cron, availability: "degraded" }], admin).canAcknowledge, false);
  assert.equal(review.checklist(marker, [core, cron], { role: "user" }), null);
  assert.equal(review.pending({ ...marker, reviewedFor: new Date(1000) }), false);
  assert.equal(review.pending({ ...marker, reviewedFor: new Date(999) }), true);
});

test("fresh R2 drill requires an independently recorded manifest digest and an explicit incident", () => {
  const input = [
    "--backup-id",
    "2099-01-01T00-00-00-000Z-123456",
    "--recovery-digest",
    "a".repeat(64),
    "--source-sha",
    "b".repeat(40),
    "--incident-at",
    "2026-01-01T00:00:00.000Z",
    "--confirm",
    "FRESH_DATABASE_example"
  ];
  assert.equal(portableR2.options(input).recoveryDigest, "a".repeat(64));
  assert.throws(() => portableR2.options(input.slice(2)), /invalid_r2_drill_arguments/);
  assert.throws(
    () => portableR2.options([...input, "--incident-at", "2026-01-01T00:00:00.000Z"]),
    /invalid_r2_drill_arguments/
  );
});
