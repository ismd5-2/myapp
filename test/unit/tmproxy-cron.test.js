const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("TMProxy is available as a first-class cron task without a second scheduler", () => {
  const job = read("models/CronJob.js");
  const run = read("models/CronRun.js");
  const service = read("services/cron.js");
  const router = read("routers/adminCron.js");
  const frontend =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system-cron.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  assert.match(job, /"tmproxy"/);
  assert.match(run, /"tmproxy"/);
  assert.match(service, /tmproxy\.getNewProxy\("random"\)/);
  assert.match(service, /name: "TMProxy refresh"/);
  assert.match(service, /intervalMinutes: 60/);
  assert.match(
    router,
    /const CRON_TASKS = \[\s*"backup",\s*"backup_verify",\s*"disaster_recovery_drill",\s*"http",\s*"tmproxy"/
  );
  assert.match(
    frontend,
    /const task = select\(\s*\[\s*"http",\s*"backup",\s*"backup_verify",\s*"disaster_recovery_drill",\s*"tmproxy",\s*\.\.\.cleanupTasks\s*\]/
  );
  assert.match(frontend, /TMProxy refresh/);
});
