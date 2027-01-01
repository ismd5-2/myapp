const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { normalizeRequest } = require("../../services/cronHttp");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("HTTP cron can opt in to bounded response history", () => {
  const enabled = normalizeRequest({ url: "https://example.com/health", method: "GET", saveResponse: true });
  assert.equal(enabled.saveResponse, true);
  const disabled = normalizeRequest({ url: "https://example.com/health", method: "GET" });
  assert.equal(disabled.saveResponse, true);
  assert.equal(normalizeRequest({ url: "https://example.com/health", saveResponse: false }).saveResponse, false);
});

test("cron execution, admin API and Metronic UI wire run history", () => {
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
  assert.match(service, /CronRun\.create/);
  assert.match(read("services/cronHistory.js"), /cron_history_days/);
  assert.match(router, /\/cron\/:id\/runs/);
  assert.match(router, /archivedAt: new Date/);
  assert.doesNotMatch(router, /CronRun\.deleteMany/);
  assert.match(frontend, /saveResponse/);
  assert.match(frontend, /URLSearchParams\(\{ limit, paged: "1", q: filters\.q \|\| "" \}\)/);
  assert.match(frontend, /App\.ui\.dataTable\(\{/);
  assert.match(frontend, /data\.cronHistory|cronHistory/);
});

test("core retention cron is accepted by CronRun history", () => {
  const mongoose = require("mongoose");
  const CronRun = require("../../models/CronRun");
  const now = new Date();
  const item = new CronRun({
    job: new mongoose.Types.ObjectId(),
    jobName: "Cleanup core retention data",
    task: "retention_cleanup",
    status: "success",
    startedAt: now,
    finishedAt: now
  });
  assert.equal(item.validateSync(), undefined);
});

test("cron response history is bounded at one megabyte end-to-end", () => {
  const http = read("services/cronHttp.js");
  const service = read("services/cron.js");
  const model = read("models/CronRun.js");
  const frontend =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system-cron.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  assert.match(http, /MAX_RESPONSE_BYTES = 1024 \* 1024/);
  assert.match(service, /slice\(0, 1048576\)/);
  assert.match(model, /maxlength: 1048576/);
  assert.match(frontend, /tối đa 1 MB|up to 1 MB/);
});

test("Cron history caps age, count and UTF-8 response bytes without dropping all newest evidence", () => {
  const { staleIds } = require("../../services/cronHistory");
  const now = new Date("2026-11-12T00:00:00Z");
  const rows = [
    { _id: "new", finishedAt: now, bytes: 800 },
    { _id: "large", finishedAt: now, bytes: 500 },
    { _id: "small", finishedAt: now, bytes: 100 },
    { _id: "over-count", finishedAt: now, bytes: 1 },
    { _id: "old", finishedAt: new Date("2020-01-01"), bytes: 1 }
  ];
  assert.deepEqual(staleIds(rows, { days: 90, count: 2, bytes: 1000 }, now), ["large", "over-count", "old"]);
});
