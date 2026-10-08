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
  assert.match(source, /async function verify\(id\)/);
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
  const admin = read("routers/admin.js");
  const cron = read("services/cron.js");
  const cli = read("scripts/dr-restore.js");
  const ui = read("public/js/admin/system.js");

  assert.match(admin, /backups\/disaster-recovery\/status/);
  assert.match(admin, /backups\/disaster-recovery\/drill/);
  assert.match(admin, /backups\/offsite\/:id\/verify/);
  assert.match(admin, /backups\/offsite\/prune/);
  assert.match(cron, /Weekly disaster recovery drill/);
  assert.match(cron, /DR_DRILL_ENABLED/);
  assert.match(cli, /RESTORE CLEAN ENVIRONMENT/);
  assert.match(cli, /--apply/);
  assert.match(ui, /Disaster Recovery/);
  assert.match(ui, /addon-data/);
});
