const { localizedSource } = require("../helpers/frontend-i18n");
("use strict");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const service = require("../../services/sloCapacity");
const budget = require("../../services/sloBudget");

const root = path.join(__dirname, "..", "..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("SLO classifies HTTP groups once, including generic APIs", () => {
  assert.equal(service.classify({ method: "POST", path: "/api/auth/login" }), "auth");
  assert.equal(service.classify({ method: "GET", path: "/api/admin/users" }), "adminApi");
  assert.equal(service.classify({ method: "GET", path: "/about" }), "publicPages");
  assert.equal(service.classify({ method: "GET", path: "/api/system/health" }), "api");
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

test("SLO keeps local measurements available when MongoDB is disconnected", async () => {
  const results = await Promise.all([1, 24, 168].map(historyHours => service.snapshot({ historyHours })));
  assert.deepEqual(
    results.map(value => value.baseline.hours),
    [1, 24, 168]
  );
  for (const [index, result] of results.entries()) {
    assert.equal(result.measuredAt, results[0].measuredAt);
    assert.equal(result.cluster.localOnly, true);
    assert.equal(result.capacity.mongodb.status, "down");
    assert.equal(result.capacity.jobs.backlog, null);
    assert.equal(result.capacity.webhooks.status, "unavailable");
    assert.equal(result.baseline.available, false);
    assert.equal(result.baseline.summary.peakJobBacklog, null);
    assert.equal(result.baseline.hours, [1, 24, 168][index]);
  }
});

test("SLO resolves incidents only once the group has usable measurements", async t => {
  const incidents = require("../../services/incidents");
  const events = require("../../services/eventBus");
  t.mock.method(incidents, "capture", async () => ({ _id: "fixture" }));
  const setStatus = t.mock.method(incidents, "setStatus", async () => {});
  const emit = t.mock.method(events, "emit", async () => {});
  const { evaluate } = service.__test;
  const policy = service.DEFAULT_SETTINGS.slo.auth;
  const read = status => ({
    cluster: { status: "healthy" },
    settings: { ...service.DEFAULT_SETTINGS, alertConsecutive: 1 },
    slo: { auth: { status, policy, errorRatePct: 5, latency: { p95Ms: 200 } } },
    breaches: []
  });
  await evaluate(read("breach"));
  await evaluate(read("insufficient"));
  assert.equal(setStatus.mock.callCount(), 0);
  await evaluate(read("healthy"));
  assert.deepEqual(setStatus.mock.calls[0].arguments, ["fixture", "resolved"]);
  assert.deepEqual(
    emit.mock.calls.map(call => call.arguments[0]),
    ["slo.threshold.breached", "slo.threshold.recovered"]
  );
});

test("SLO budget uses distinct completed intervals and preserves missing cluster samples", () => {
  const end = Date.parse("2026-12-01T08:30:00Z");
  const { BUCKET_MS, PUBLISH_DELAY_MS } = budget;
  const traffic = {
    api: new Map([
      [end - BUCKET_MS - 10000, { count: 3, errors: 3 }],
      [end - BUCKET_MS, { count: 100, errors: 1 }],
      [end - 10000, { count: 100, errors: 3 }],
      [end, { count: 10, errors: 10 }]
    ])
  };
  const complete = budget.localBucket(traffic, end - 2 * BUCKET_MS, end + 1000);
  assert.deepEqual(complete, { endsAt: end, groups: { api: { samples: 200, errors: 4 } } });
  assert.equal(budget.localBucket(traffic, end - 1000, end + 1000).groups, null);
  assert.equal(budget.mergeBucket([{ errorBudget: complete }, {}], complete, true).groups, null);
  assert.equal(budget.mergeBucket([{ errorBudget: complete }], complete, false).groups, null);
  const across = budget.mergeBucket([{ errorBudget: complete }, { errorBudget: complete }], complete, true);
  assert.deepEqual(across.groups.api, { samples: 400, errors: 8 });
  const rows = Array.from({ length: 72 }, (_, i) => ({
    endsAt: end - i * BUCKET_MS,
    groups: { api: { samples: 100, errors: i < 3 ? 2 : 0 } }
  }));
  const settings = { minSamples: 20, slo: { api: { targetPct: 99 } } };
  const now = end + PUBLISH_DELAY_MS;
  const windows = budget.summary(rows, settings, now).groups.api;
  assert.deepEqual(
    windows.slice(0, 2).map(window => window.rate),
    [2, 0.5]
  );
  assert.ok(Math.abs(windows[2].rate - 1 / 12) < 1e-12);
  assert.equal(budget.summary(rows.slice(1), settings, now).groups.api[0].status, "incomplete");
  assert.equal(budget.summary(rows, { ...settings, minSamples: 301 }, now).groups.api[0].status, "insufficient");
  assert.equal(
    budget.summary(rows, { ...settings, slo: { api: { targetPct: 100 } } }, now).groups.api[0].status,
    "exhausted"
  );
});

test("capacity trend peaks within an hour and keeps empty and degraded intervals null", () => {
  const from = Date.parse("2026-12-01T00:00:00Z");
  const row = (minutes, jobBacklog, clusterComplete = true) => ({
    measuredAt: new Date(from + minutes * 60000),
    jobBacklog,
    clusterComplete
  });
  const items = [row(5, 7), row(12, 9), row(72, 30, false), row(140, 0)];
  const value = budget.trend(items, from, from + 179 * 60000, 6);
  assert.equal(value.intervalMinutes, 60);
  assert.deepEqual(
    value.points.map(item => item.jobBacklog),
    [9, null, 0]
  );
  assert.equal(budget.trend(items, from, from + 60 * 60000, 1).intervalMinutes, 5);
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
  const shell = read("admin-assets/js/admin.js");
  const system = read("admin-assets/js/admin/system.js");
  const ui = read("admin-assets/js/slo-capacity.js");

  assert.match(services, /const sloCapacity = require\("\.\/sloCapacity"\)/);
  assert.match(app, /app\.use\(sloCapacity\.middleware\)/);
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
  assert.match(system, /loadScript\("\/api\/admin\/assets\/js\/slo-capacity\.js"\)/);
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
