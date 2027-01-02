const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const CronJob = require("../../models/CronJob");
const CronRun = require("../../models/CronRun");
const disasterRecovery = require("../../services/disasterRecovery");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));
test("restore capacity uses measured expansion, checkpoint estimate and other upload reservations", async t => {
  const backup = require("../../services/backup"),
    transfer = require("../../services/backupTransfer"),
    policy = require("../../services/backupUploadPolicy");
  const free = 40 * 1024 ** 3;
  t.mock.method(require("node:fs/promises"), "statfs", async () => ({ bavail: free, bsize: 1 }));
  t.mock.method(require("node:os"), "freemem", () => 1024 ** 3);
  t.mock.method(transfer, "reservedBytes", async () => 2 * 1024 ** 3);
  t.mock.method(backup, "recoveryFootprint", async () => ({ checkpointBytes: 3 * 1024 ** 3 }));
  const options = {
    info: { collections: [{ bytes: 1024 ** 3 }] },
    verification: {
      sourceArchive: { expandedTarBytes: 1024 ** 3 },
      runtimeArchive: { expandedTarBytes: 4 * 1024 ** 3 }
    }
  };
  const result = await disasterRecovery.resources(5 * 1024 ** 3, options);
  assert.equal(result.basis, "measured_archives_estimated_checkpoint");
  assert.equal(result.requiredBytes, 24 * 1024 ** 3);
  assert.equal(result.phases.snapshotBytes, 5 * 1024 ** 3);
  assert.equal(result.phases.checkpointSnapshotBytes, 3 * 1024 ** 3);
  assert.equal(result.availableBytes, free - 2 * 1024 ** 3 - policy.policy().reserveBytes);
  assert.equal(result.hostCapacity, "unverified");
  assert.equal(result.sufficient, true, "large archives are no longer rejected solely by compressed size times ten");
  for (const [scope, components, expected] of [
    ["database", null, 13],
    ["code", null, 16],
    ["runtime-files", null, 21],
    ["custom", ["database"], 13],
    ["custom", ["runtime-files"], 21],
    ["custom", ["code", "runtime-files"], 24]
  ]) {
    const value = await disasterRecovery.resources(5 * 1024 ** 3, { ...options, scope, components });
    assert.equal(value.requiredBytes, expected * 1024 ** 3, scope + " " + components);
  }
  const frozen = await disasterRecovery.resources(5 * 1024 ** 3, { ...options, snapshotAlreadyFrozen: true });
  assert.equal(frozen.phases.snapshotBytes, 0, "already allocated input must not be counted twice");
  assert.equal(frozen.requiredBytes, 19 * 1024 ** 3);
  const legacy = await disasterRecovery.resources(5 * 1024 ** 3, {
    ...options,
    info: { collections: [{ name: "legacy" }] },
    snapshot: { databaseBytes: 2 * 1024 ** 3 },
    scope: "database"
  });
  assert.equal(legacy.phases.databaseBytes, 4 * 1024 ** 3, "legacy NDJSON uses measured bytes");
  await assert.rejects(disasterRecovery.resources(Number.MAX_SAFE_INTEGER), /backup_capacity_unknown/);
  assert.equal((await disasterRecovery.resources(5 * 1024 ** 3)).basis, "legacy_compressed_estimate");
});

test("P3 backup covers durable runtime volumes and excludes them from source archive", () => {
  const source = read("services/backup.js");
  assert.match(source, /RUNTIME_DIRS = \["public\/uploads", "public\/custom", "addon-data", "locales\/runtime"\]/);
  assert.match(source, /"--exclude=\.env"/);
  assert.match(source, /"--exclude=public\/uploads"/);
  assert.match(source, /"--exclude=public\/custom"/);
  assert.match(source, /"--exclude=addon-data"/);
  assert.match(source, /recovery\.json/);
  assert.match(source, /verifyRecoveryManifest/);
  assert.match(source, /sha256/);
});

test("P3 offsite lifecycle supports retention, deletion and direct restore verification", () => {
  const source = read("services/backupOffsite.js");
  assert.match(source, /DeleteObjectCommand/);
  assert.match(source, /backup_offsite_retention_count/);
  assert.match(source, /async function pruneUnlocked/);
  assert.match(source, /async function verify\(id, \{ assertLease \}/);
  assert.match(source, /source: "offsite"/);
  assert.match(source, /BACKUP_OFFSITE_ENABLED/);
  assert.match(source, /BACKUP_S3_PREFIX/);
});

test("DR cron history accepts verification and full recovery drill tasks", () => {
  for (const task of ["backup_verify", "disaster_recovery_drill"]) {
    const job = new CronJob({
      name: "job-" + task,
      task,
      schedule: { type: "daily", time: "03:00", timezone: "UTC" }
    });
    assert.equal(job.validateSync(), undefined, task + " must be valid for CronJob");

    const run = new CronRun({
      job: "507f1f77bcf86cd799439011",
      jobName: "run-" + task,
      task,
      status: "success",
      startedAt: new Date(),
      finishedAt: new Date()
    });
    assert.equal(run.validateSync(), undefined, task + " must be valid for CronRun");
  }
});

test("DR targets are bounded and default to 24h RPO / 120m RTO", () => {
  const previous = globalThis.configs;
  globalThis.configs = {};
  try {
    const result = disasterRecovery.targets();
    assert.equal(result.rpoHours, 24);
    assert.equal(result.rtoMinutes, 120);
  } finally {
    globalThis.configs = previous;
  }
});

test("admin and CLI expose guarded recovery workflows", () => {
  const admin = read("routers/adminBackups.js");
  const cron = read("services/cron.js");
  const cli = read("scripts/dr-restore.js");
  const ui = read("admin-assets/js/admin/system-backups.js");

  assert.match(admin, /backups\/disaster-recovery\/status/);
  assert.match(admin, /backups\/disaster-recovery\/drill/);
  assert.match(admin, /backups\/offsite\/:id\/verify/);
  assert.match(admin, /backups\/offsite\/prune/);
  assert.match(cron, /recoverySchedule.reconcile/);
  assert.match(cron, /DR_DRILL_ENABLED/);
  assert.match(cli, /RESTORE CLEAN ENVIRONMENT/);
  assert.match(cli, /--apply/);
  assert.match(ui, /Disaster Recovery/);
  assert.match(ui, /addon-data/);
});

test("recovery schedule reserves time for retries without rewriting custom or disabled jobs", () => {
  const plan = require("../../services/recoverySchedule");
  const job = {
    task: plan.DRILL,
    name: "Weekly disaster recovery drill",
    enabled: true,
    schedule: { type: "weekly", timezone: "Asia/Ho_Chi_Minh", time: "04:30", weekdays: [0], intervalMinutes: 10080 }
  };
  assert.equal(plan.legacy(job), true);
  assert.equal(plan.legacy({ ...job, enabled: false }), false);
  assert.equal(plan.legacy({ ...job, schedule: { ...job.schedule, weekdays: [1] } }), false);
  assert.equal(plan.legacy({ ...job, misfirePolicy: "skip" }), false);
  assert.equal(plan.interval(1).intervalMinutes, 30);
  assert.equal(plan.interval(24).intervalMinutes, 720);
  assert.equal(plan.interval(168).intervalMinutes, 1440);
  const now = new Date();
  const managed = { ...job, recoveryPolicy: "managed", schedule: plan.interval(24) };
  for (const delay of [5, 10, 20, 40, 60, 60, 60]) {
    assert.equal(plan.next(managed, now, true) - now, delay * 60000);
    Object.assign(managed, plan.result(managed, true));
  }
  assert.equal(plan.result(managed, false).recoveryFailures, 0);
  assert.equal(plan.next(managed, now, false) - now, 12 * 3600000);
  assert.equal(plan.next({ ...managed, recoveryPolicy: "manual" }, now, true) - now, 12 * 3600000);
});

test("scheduled restore stops on lost ownership and rejects stale remote data", async t => {
  const tasks = require("../../services/systemTasks");
  const offsite = require("../../services/backupOffsite");
  const config = require("../../services/config");
  const writes = [];
  t.mock.method(tasks, "run", async (_, work) => work({ assertLease() {}, async update() {} }));
  t.mock.method(config, "setMany", async entries => writes.push(...entries));
  t.mock.method(config, "set", async (key, value) => writes.push({ key, value }));
  t.mock.method(require("../../services/audit"), "record", async () => {});
  t.mock.method(require("../../services/eventBus"), "emit", async () => {});
  t.mock.method(require("../../services/logger"), "error", () => {});
  const input = {
    source: "offsite",
    scheduled: true,
    report: {
      operations: { scheduledDrillEligible: true },
      offsite: { enabled: true, configured: true, latest: { id: "2026-12-17T05-27-15-343Z-830943" } }
    }
  };
  let live = true;
  const result = { recoveryReady: true, success: true, recoveryCreatedAt: new Date().toISOString() };
  const verify = t.mock.method(offsite, "verify", async (id, options) => {
    options.assertLease();
    live = false;
    return result;
  });
  await assert.rejects(
    disasterRecovery.drill({
      ...input,
      assertLease() {
        if (!live) throw new Error("lease_lost");
      }
    }),
    /lease_lost/
  );
  assert.equal(writes.length, 0);
  verify.mock.mockImplementation(async () => ({ ...result, recoveryCreatedAt: "2001-01-01T00:00:00Z" }));
  await assert.rejects(disasterRecovery.drill(input), /outside RPO/);
  verify.mock.mockImplementation(async () => result);
  t.mock.method(offsite, "currentVerification", async () => null);
  await assert.rejects(disasterRecovery.drill(input), /evidence unavailable/);
  assert.ok(writes.every(row => row.value.status === "failed"));
  assert.equal(verify.mock.callCount(), 3);
});

test("binary payloads do not get expanded into arrays when checking restored credentials", () => {
  const buffer = Buffer.alloc(1024);
  Object.defineProperty(buffer, "sentinel", {
    enumerable: true,
    get() {
      throw new Error("binary traversed");
    }
  });
  const check = require("../../services/backupVerification").checkSecrets;
  check({ data: buffer }, {});
  assert.throws(() => check({ payload: "plaintext" }, {}, "emailoutboxes"), /decryptability/);
});
