const { localizedSource } = require("../helpers/frontend-i18n");
("use strict");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const service = require("../../services/sloCapacity");

const root = path.join(__dirname, "..", "..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("P4 classifies only the SLO request groups and ignores static/API noise", () => {
  assert.equal(service.classify({ method: "POST", path: "/api/auth/login" }), "auth");
  assert.equal(service.classify({ method: "GET", path: "/api/admin/users" }), "adminApi");
  assert.equal(service.classify({ method: "GET", path: "/about" }), "publicPages");
  assert.equal(service.classify({ method: "GET", path: "/api/system/health" }), null);
  assert.equal(service.classify({ method: "POST", path: "/contact" }), null);
});

test("P4 rolling SLO summary exposes p50/p95/p99, errors and sample gate", () => {
  for (let i = 1; i <= 20; i += 1) service.record("auth", i * 10, i !== 20, i === 20 ? 500 : 200);
  const value = service.__test.summary("auth", { targetPct: 99, p95Ms: 180, errorRatePct: 10 }, 20);
  assert.equal(value.samples >= 20, true);
  assert.equal(value.latency.p50Ms >= 100, true);
  assert.equal(value.latency.p95Ms >= 190, true);
  assert.equal(value.latency.p99Ms >= value.latency.p95Ms, true);
  assert.equal(value.errors >= 1, true);
  assert.equal(value.status, "breach");
});

test("P4 settings normalize bounded SLO and capacity thresholds", () => {
  const value = service.__test.normalizeSettings({
    minSamples: 50,
    alertConsecutive: 4,
    slo: { auth: { targetPct: 99.9, p95Ms: 500, errorRatePct: 0.5 } },
    capacity: { requestRps: 75, jobBacklog: 250 }
  });
  assert.equal(value.minSamples, 50);
  assert.equal(value.alertConsecutive, 4);
  assert.equal(value.slo.auth.targetPct, 99.9);
  assert.equal(value.slo.auth.p95Ms, 500);
  assert.equal(value.capacity.requestRps, 75);
  assert.equal(value.capacity.jobBacklog, 250);

  const fallback = service.__test.normalizeSettings({ minSamples: 0, capacity: { requestRps: -1 } });
  assert.equal(fallback.minSamples, service.DEFAULT_SETTINGS.minSamples);
  assert.equal(fallback.capacity.requestRps, service.DEFAULT_SETTINGS.capacity.requestRps);
});

test("P4 capacity threshold evaluation returns only meaningful breaches", () => {
  const breaches = service.__test.capacityBreaches(
    {
      requestRatePerSecond: 50,
      jobs: { backlog: 101 },
      webhooks: { backlog: 2 },
      socketConnections: 5,
      eventLoop: { p95Ms: 20 },
      process: { rssMb: 200 },
      mongodb: { latencyMs: 10 },
      redis: { latencyMs: 5 }
    },
    service.DEFAULT_SETTINGS.capacity
  );
  assert.deepEqual(
    breaches.map(item => item.key),
    ["requestRps", "jobBacklog"]
  );
});

test("P4 is wired once through service index, app lifecycle, workers, realtime, retention and admin UI", () => {
  const app = read("app.js");
  const server = read("server.js");
  const services = read("services/index.js");
  const jobs = read("services/jobQueue.js");
  const webhooks = read("services/webhooks.js");
  const realtime = read("services/realtime.js");
  const retention = read("services/retention.js");
  const admin = read("routers/admin.js");
  const shell = read("public/js/admin.js");
  const system = read("public/js/admin/system.js");
  const ui = read("public/js/slo-capacity.js");

  assert.match(services, /const sloCapacity = require\("\.\/sloCapacity"\)/);
  assert.match(app, /app\.use\(require\("\.\/services\/sloCapacity"\)\.middleware\)/);
  assert.match(server, /await services\.sloCapacity\.init\(\)/);
  assert.match(server, /services\.sloCapacity\.stop\(\)/);
  assert.match(jobs, /recordJob\(performance\.now\(\) - started, succeeded\)/);
  assert.match(webhooks, /recordWebhook\(history\.durationMs, !failure, history\.statusCode\)/);
  assert.match(realtime, /system:capacity-watch/);
  assert.match(retention, /capacitySamples/);
  const capacity = read("services/sloCapacity.js");
  assert.match(capacity, /alertConsecutive/);
  assert.match(capacity, /alertCooldownMinutes/);
  assert.match(capacity, /require\("\.\/incidents"\)\.capture/);
  assert.match(capacity, /require\("\.\/incidents"\)[\s\S]{0,40}\.setStatus/);
  assert.match(capacity, /slo\.threshold\.breached/);
  assert.match(capacity, /slo\.threshold\.recovered/);
  assert.match(admin, /"\/system\/capacity"/);
  assert.match(admin, /"\/system\/capacity\/settings"/);
  assert.match(shell, /\["capacity", App\.t\("frontend.admin.slo_capacity"\)/);
  assert.match(system, /loadScript\("\/js\/slo-capacity\.js"\)/);
  assert.match(ui, /window\.renderSloCapacity/);
});

test("P4 ships four explicit safe load-test profiles and blocks production by default", () => {
  const load = read("scripts/load-test.js");
  for (const profile of ["guest", "login", "webhook", "share"]) assert.match(load, new RegExp("\\b" + profile + ":"));
  assert.match(load, /LOAD_TEST_ALLOW_PRODUCTION/);
  assert.match(load, /Production load test blocked/);
  assert.match(load, /p50/);
  assert.match(load, /p95/);
  assert.match(load, /p99/);
});
