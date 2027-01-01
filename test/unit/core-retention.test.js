const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("retention registry owns all historical-data retention defaults", () => {
  const retention = require("../../services/retention");
  assert.deepEqual(Object.keys(retention.DEFINITIONS), [
    "trash",
    "backups",
    "audit",
    "analytics",
    "emails",
    "systemLogs",
    "webhookDeliveries",
    "coreEvents",
    "systemTasks",
    "securityDefense",
    "capacitySamples",
    "userActivity"
  ]);
  assert.equal(retention.normalizeDays(1), 1);
  assert.equal(retention.normalizeDays(3650), 3650);
  assert.equal(retention.normalizeDays(0, 90), 90);
  assert.equal(retention.days("trash"), 30);
  assert.equal(retention.DEFINITIONS.trash.kind, "trash");
  assert.equal(retention.days("backups"), 30);
  assert.equal(retention.days("audit"), 90);
  assert.equal(retention.days("coreEvents"), 30);
  assert.equal(retention.days("capacitySamples"), 30);
  assert.equal(retention.days("userActivity"), 90);
});

test("fixed historical TTL indexes are replaced by configurable retention migration", () => {
  for (const file of ["models/CoreEvent.js", "models/SecurityDefenseEvent.js", "models/UserActivity.js"]) {
    const source = read(file);
    assert.doesNotMatch(source, /expireAfterSeconds/);
    assert.match(source, /index\(\{ createdAt: 1 \}\)/);
  }
  const migration = read("migrations/20261005_002_retention_manager.js");
  assert.match(migration, /expireAfterSeconds/);
  assert.match(migration, /dropIndex/);
  assert.match(migration, /createIndex\(\{ createdAt: 1 \}/);
  const discovered = require("../../services/migrations").discover();
  assert.ok(discovered.some(item => item.id === "20261005_002_retention_manager"));
});

test("system task and user activity retention are no longer hard-coded", () => {
  const tasks = read("services/systemTasks.js");
  const activity = read("services/userActivity.js");
  assert.doesNotMatch(tasks, /SystemTask\.deleteMany\(\{ createdAt/);
  assert.match(activity, /retention"\)\.days\("userActivity"\)/);
});

test("Cron keeps schedules but reads cleanup days from Retention Manager", () => {
  const model = read("models/CronJob.js");
  const cron = read("services/cron.js");
  const router = read("routers/adminCron.js");
  const frontend =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system-cron.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  assert.match(model, /"retention_cleanup"/);
  assert.match(cron, /retention\.runByTask\(locked\.task, \{[\s\S]*?assert: assertLease/);
  assert.match(cron, /retention\.runCore\(\{[\s\S]*?assert: assertLease/);
  assert.match(cron, /Cleanup core retention data/);
  assert.match(cron, /retention\.days\("backups"\)/);
  assert.match(router, /services\.retention\.setDaysByTask/);
  assert.match(frontend, /Core retention cleanup/);
});

test("Retention Manager is exposed through permissions, API, SystemTask and Metronic UI", () => {
  const permissions = require("../../services/permissionEngine");
  const router = read("routers/coreAdmin.js");
  const ui = read("admin-assets/js/core-platform.js") + read("admin-assets/js/retention-manager.js");
  const runner = read("services/retentionExecution.js");
  assert.ok(permissions.grants().includes("retention.read"));
  assert.ok(permissions.grants().includes("retention.write"));
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/core/retention", method: "GET" }), "retention.read");
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/core/retention/audit", method: "PUT" }),
    "retention.write"
  );
  assert.match(router, /router\.get\("\/retention"/);
  assert.match(router, /router\.put\("\/retention\/:key"/);
  assert.match(router, /router\.post\("\/retention\/:key\/run"/);
  assert.match(runner, /tasks\.start/);
  assert.match(router, /action: "retention\.update"/);
  assert.match(runner, /action: "retention\.run_requested"/);
  assert.match(read("admin-assets/js/admin.js"), /\["retention", App\.t\("cleanup_manager.title"\)\]/);
  assert.match(ui, /async function renderRetention/);
  assert.match(ui, /estimatedBytes/);
  assert.match(ui, /App\.confirm/);
});

test("retention initializes after config and before services that consume retention values", () => {
  const server = read("server.js");
  const configIndex = server.indexOf("services.config.load()");
  const retentionIndex = server.indexOf("services.retention.init()");
  const permissionsIndex = server.indexOf("services.permissionEngine.init()");
  assert.ok(configIndex >= 0);
  assert.ok(retentionIndex > configIndex);
  assert.ok(permissionsIndex > retentionIndex);
  assert.match(read("services/index.js"), /const retention = require\("\.\/retention"\)/);
});
