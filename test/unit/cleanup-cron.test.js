const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const cleanup = require("../../services/cleanup");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("cleanup retention is bounded", () => {
  assert.equal(cleanup.retentionDays(1), 1);
  assert.equal(cleanup.retentionDays(3650), 3650);
  assert.equal(cleanup.retentionDays(0), 30);
  assert.equal(cleanup.retentionDays(3651), 30);
});

test("cleanup tasks are native Cron jobs with seeded defaults", () => {
  const job = read("models/CronJob.js");
  const run = read("models/CronRun.js");
  const service = read("services/cron.js");
  const router = read("routers/adminCron.js");
  const frontend =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/system-cron.js") +
    read("admin-assets/js/admin/system-backups.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  for (const task of ["backup_cleanup", "audit_cleanup", "analytics_cleanup"]) {
    assert.match(job, new RegExp(task));
    assert.match(run, new RegExp(task));
    assert.match(service, new RegExp(task));
    assert.match(router, new RegExp(task));
    assert.match(frontend, new RegExp(task));
  }
  assert.match(service, /Cleanup old backups/);
  assert.match(service, /Cleanup audit logs/);
  assert.match(service, /Cleanup analytics logs/);
  assert.match(router, /retentionDays/);
  assert.match(frontend, /cleanupDays/);
});

test("backup admin surface supports archive download and deletion", () => {
  const backup = read("services/backup.js");
  const router = read("routers/adminBackups.js");
  const frontend =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/system-cron.js") +
    read("admin-assets/js/admin/system-backups.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  assert.match(backup, /async function archive/);
  assert.match(backup, /async function removeOlderThan/);
  assert.match(backup, /const remove = id => operationLock\.run/);
  assert.match(router, /\/backups\/:id\/download/);
  assert.match(router, /router\.delete\("\/backups\/:id"/);
  assert.match(frontend, /Tải xuống|Download/);
  assert.match(frontend, /method: "DELETE"/);
});

test("cleanup candidates retain newest, restorable and last verified local backup", () => {
  const backup = require("../../services/backup");
  const old = new Date(Date.now() - 180 * 86400000).toISOString();
  const previous = globalThis.configs;
  try {
    globalThis.configs = Object.freeze({
      backup_last_verification: { id: "known-good", success: true, source: "local" }
    });
    const items = [
      { id: "newest", createdAt: old },
      { id: "known-good", createdAt: old },
      { id: "eligible", createdAt: old }
    ];
    assert.deepEqual(
      backup.cleanupCandidates(items, Date.now()).map(item => item.id),
      ["eligible"]
    );
  } finally {
    globalThis.configs = previous;
  }
});
