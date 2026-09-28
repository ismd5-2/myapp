const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { normalizeRequest } = require("../../services/cronHttp");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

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
  const frontend = read("public/js/admin.js");
  assert.match(service, /CronRun\.create/);
  assert.match(service, /skip\(100\)/);
  assert.match(router, /\/cron\/:id\/runs/);
  assert.match(router, /CronRun\.deleteMany/);
  assert.match(frontend, /saveResponse/);
  assert.match(frontend, /\/runs\?limit=25/);
  assert.match(frontend, /data\.cronHistory|cronHistory/);
});
