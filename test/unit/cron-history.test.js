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
  const router = read("routers/admin.js");
  const frontend =
    read("public/js/admin.js") +
    read("public/js/admin/analytics.js") +
    read("public/js/admin/users.js") +
    read("public/js/admin/website.js") +
    read("public/js/admin/system.js") +
    read("public/js/admin/addons.js") +
    read("public/js/admin/security.js");
  assert.match(service, /CronRun\.create/);
  assert.match(service, /cron_history_days/);
  assert.match(router, /\/cron\/:id\/runs/);
  assert.match(router, /archivedAt: new Date/);
  assert.doesNotMatch(router, /CronRun\.deleteMany/);
  assert.match(frontend, /saveResponse/);
  assert.match(frontend, /URLSearchParams\(\{ limit: String\(limit\), paged: "1" \}\)/);
  assert.match(frontend, /App\.ui\.remoteTable\(\{/);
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
    read("public/js/admin.js") +
    read("public/js/admin/analytics.js") +
    read("public/js/admin/users.js") +
    read("public/js/admin/website.js") +
    read("public/js/admin/system.js") +
    read("public/js/admin/addons.js") +
    read("public/js/admin/security.js");

  assert.match(http, /MAX_RESPONSE_BYTES = 1024 \* 1024/);
  assert.match(service, /slice\(0, 1048576\)/);
  assert.match(model, /maxlength: 1048576/);
  assert.match(frontend, /tối đa 1 MB|up to 1 MB/);
});
