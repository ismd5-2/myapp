const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const monitor = require("../../services/traceObservability");
const config = require("../../services/config");
const logger = require("../../services/logger");
const SystemLog = require("../../models/SystemLog");

const root = path.resolve(__dirname, "../..");
const read = pathname => fs.readFileSync(path.join(root, pathname), "utf8");

test("advanced admin tab uses Metronic, permissions and vi/en keys", () => {
  const en = require("../../locales/en.json").trace_monitor;
  const vi = require("../../locales/vi.json").trace_monitor;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(vi).sort());
  assert.match(read("admin-assets/js/core-platform.js"), /"tracing".*"trace_monitor.title".*"system.read"/);
  assert.match(read("admin-assets/js/admin-tracing.js"), /alertPager = App\.ui\.dataTable\(/);
  assert.match(read("admin-assets/js/admin-tracing.js"), /renderTraceMonitor/);
  assert.match(read("routers/coreAdmin.js"), /require\("\.\/tracingAdmin"\)/);
  assert.match(read("middleware/requestContext.js"), /traceObservability.*recordRequest/);
});

test("waterfall converts nanosecond spans without leaking arbitrary attributes", () => {
  const start = 1000000000000n;
  const raw = {
    batches: [
      {
        resource: { attributes: [{ key: "service.name", value: { stringValue: "my-api" } }] },
        scopeSpans: [
          {
            spans: [
              {
                spanId: "1111111111111111",
                name: "GET /api/list",
                startTimeUnixNano: String(start),
                endTimeUnixNano: String(start + 500000000n),
                attributes: [{ key: "http.url", value: { stringValue: "https://site/?token=SECRET" } }]
              },
              {
                spanId: "2222222222222222",
                parentSpanId: "1111111111111111",
                name: "MongoDB",
                startTimeUnixNano: String(start + 100000000n),
                endTimeUnixNano: String(start + 250000000n)
              }
            ]
          }
        ]
      }
    ]
  };
  const result = monitor.waterfall(raw, "a".repeat(32));
  assert.equal(result.spans.length, 2);
  assert.equal(result.durationMs, 500);
  assert.equal(result.spans[1].offsetMs, 100);
  assert.equal(result.spans[1].durationMs, 150);
  assert.equal(result.spans[1].parentId, "1111111111111111");
  assert.doesNotMatch(JSON.stringify(result), /token|SECRET|http\.url/);
});

test("Tempo 3 protobuf JSON base64 span IDs render waterfall with valid parent links", () => {
  const raw = {
    batches: [
      {
        resource: { attributes: [{ key: "service.name", value: { stringValue: "production-api" } }] },
        scopeSpans: [
          {
            spans: [
              {
                spanId: "KJpCvBfeOxM=",
                name: "GET /api/system/ready",
                startTimeUnixNano: "1792609557000000000",
                endTimeUnixNano: "1792609557500000000"
              },
              {
                spanId: "Y3tguNGcD0o=",
                parentSpanId: "KJpCvBfeOxM=",
                name: "middleware - <anonymous>",
                startTimeUnixNano: "1792609557100000000",
                endTimeUnixNano: "1792609557300000000"
              }
            ]
          }
        ]
      }
    ]
  };
  const result = monitor.waterfall(raw, "a".repeat(32));
  assert.equal(result.spans.length, 2);
  assert.equal(result.spans[0].id, Buffer.from("KJpCvBfeOxM=", "base64").toString("hex"));
  assert.equal(result.spans[1].parentId, result.spans[0].id);
  assert.equal(result.spans[1].offsetMs, 100);
  assert.equal(result.spans[1].durationMs, 200);
  assert.equal(result.durationMs, 500);
  assert.equal(result.spans[1].service, "production-api");
});

test("validation rejects Trace ID injection and fixed Tempo endpoint is queried", async t => {
  await assert.rejects(monitor.lookupTrace("not-an-id"), error => error.statusCode === 400);
  const old = process.env.TEMPO_QUERY_URL;
  process.env.TEMPO_QUERY_URL = "http://127.0.0.1:3200";
  t.after(() => {
    if (old === undefined) delete process.env.TEMPO_QUERY_URL;
    else process.env.TEMPO_QUERY_URL = old;
  });
  const calls = [];
  t.mock.method(global, "fetch", async (url, options) => {
    calls.push(String(url));
    assert.equal(options.redirect, "error");
    return { ok: false, status: 404 };
  });
  const id = "ab".repeat(16);
  assert.deepEqual(await monitor.lookupTrace(id), { traceId: id, notFound: true });
  const compact = "61479de4674f4f25c4a383c5f61c08";
  assert.deepEqual(await monitor.lookupTrace(compact), { traceId: compact.padStart(32, "0"), notFound: true });
  assert.deepEqual(calls, [
    "http://127.0.0.1:3200/api/traces/" + id,
    "http://127.0.0.1:3200/api/traces/" + compact.padStart(32, "0")
  ]);
});

test("slow API rate-limiting normalizes routes and does not record query strings", t => {
  const events = [];
  t.mock.method(logger, "warn", (name, details) => events.push({ name, details }));
  t.mock.method(logger, "error", (name, details) => events.push({ name, details }));
  t.mock.method(config, "get", (key, def) =>
    key === "trace_monitor_policy" ? { enabled: true, thresholdMs: 200, cooldownMinutes: 5 } : def
  );
  const req = {
    method: "GET",
    originalUrl: "/api/user/507f1f77bcf86cd799439011?token=private",
    path: "/507f1f77bcf86cd799439011",
    baseUrl: "/api/user",
    route: { path: "/:id" },
    id: "request-123",
    traceId: "ab".repeat(16)
  };
  monitor.recordRequest(req, 200, 700);
  monitor.recordRequest(req, 200, 900);
  assert.equal(events.length, 1);
  assert.equal(events[0].name, "tracing.slow_api");
  assert.equal(events[0].details.path, "/api/user/:id");
  assert.equal(events[0].details.traceId, req.traceId);
  assert.doesNotMatch(JSON.stringify(events), /507f1f77bcf86cd799439011/);
});

test("trace p95 includes fast requests and a warning does not suppress a critical event", t => {
  const events = [];
  t.mock.method(logger, "warn", (_name, details) => events.push(details));
  t.mock.method(logger, "error", (_name, details) => events.push(details));
  t.mock.method(config, "get", () => ({ enabled: true, thresholdMs: 500, cooldownMinutes: 5 }));
  const req = { method: "POST", originalUrl: "/api/test/timing", baseUrl: "/api/test", route: { path: "/timing" } };
  const before = monitor.overview();
  for (let i = 0; i < 120; i++) monitor.recordRequest(req, 200, 8);
  monitor.recordRequest(req, 200, 750);
  monitor.recordRequest(req, 503, 1700);
  monitor.recordRequest(req, 503, 1800);
  monitor.recordRequest({ ...req, originalUrl: "/api/admin/core/tracing/overview" }, 200, 8000);
  const after = monitor.overview();
  assert.equal(after.requestSamples - before.requestSamples, 123);
  assert.equal(after.samples - before.samples, 3);
  assert.equal(after.p95Ms, 10);
  assert.deepEqual(
    events.map(event => event.alert === true),
    [false, true]
  );
});

test("NotifyVN measures the first snapshot once, even after a heartbeat, refresh and expiry", async t => {
  const { EventEmitter, once } = require("node:events");
  const requestContext = require("../../middleware/requestContext");
  const notify = require("../../services/notifyVn");
  const auth = require("../../services/auth");
  const Notification = require("../../models/Notification");
  const realtime = require("../../services/realtime");
  const user = { _id: "subscriber" };
  const req = {
    method: "GET",
    path: "/api/core/v1/notifyvn/events",
    baseUrl: "/api/core",
    route: { path: "/v1/notifyvn/events" },
    user,
    apiKeyId: "key-id",
    get: () => undefined
  };
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    set() {},
    flushHeaders() {},
    write(frame) {
      this.emit(frame.startsWith("data: ") ? "snapshot" : "heartbeat");
      return true;
    },
    end() {
      this.emit("finish");
    }
  });
  const alerts = [];
  t.mock.method(logger, "warn", (name, info) => alerts.push([name, info.durationMs]));
  t.mock.method(logger, "error", (name, info) => alerts.push([name, info.durationMs]));
  t.mock.method(config, "get", (k, def) => (k === "trace_monitor_policy" ? { thresholdMs: 10000 } : def));
  t.mock.method(auth, "authenticateApiKey", async () => ({ id: req.apiKeyId, user, scopes: ["notifyvn.read"] }));
  t.mock.method(Notification, "find", () => {
    const query = Notification.where({});
    query.lean = async () => [];
    return query;
  });
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  let now = 0n;
  t.mock.method(process.hrtime, "bigint", () => now);
  t.after(() => notify.close());
  const before = monitor.overview();
  const first = once(res, "snapshot");
  const heartbeat = t.mock.fn();
  res.on("heartbeat", heartbeat);
  requestContext(req, res, () => notify.events(req, res));
  now = 20000n * 1000000n;
  t.mock.timers.tick(20000);
  assert.equal(heartbeat.mock.callCount(), 1);
  assert.equal(monitor.overview().requestSamples, before.requestSamples);
  await first;
  assert.deepEqual(alerts, [["tracing.slow_api", 20000]]);
  const next = once(res, "snapshot");
  now = 60000n * 1000000n;
  notify.wake(realtime.userChannel(user._id));
  await next;
  now = 300000n * 1000000n;
  const finished = once(res, "finish");
  t.mock.timers.tick(280000);
  await finished;
  assert.equal(monitor.overview().requestSamples, before.requestSamples + 1);
  assert.equal(alerts.length, 1);
});

test("first stream data survives disconnect and regular errors still use finish timing", t => {
  const { EventEmitter } = require("node:events");
  const requestContext = require("../../middleware/requestContext");
  let now = 0n;
  t.mock.method(process.hrtime, "bigint", () => now);
  const samples = [];
  t.mock.method(monitor, "recordRequest", (_req, code, ms) => samples.push([code, ms]));
  for (const code of [200, 403, 429, 503]) {
    const req = { get: () => undefined };
    const res = Object.assign(new EventEmitter(), { set() {}, statusCode: code });
    requestContext(req, res, () => {});
    now += 12000000n;
    if (code === 200) req.recordFirstEvent();
    now += 300000000000n;
    res.emit(code === 200 ? "close" : "finish");
  }
  assert.deepEqual(samples, [
    [200, 12],
    [403, 300012],
    [429, 300012],
    [503, 300012]
  ]);
});

test("waterfall recognizes OTLP error status, legacy HTTP status and truncation", () => {
  const spans = Array.from({ length: 301 }, (_, i) => ({
    spanId: (i + 1).toString(16).padStart(16, "0"),
    startTimeUnixNano: "1000050000",
    endTimeUnixNano: "1050100000",
    status: { code: "STATUS_CODE_ERROR" },
    attributes: [{ key: "http.status_code", value: { intValue: "503" } }]
  }));
  const trace = monitor.waterfall({ resourceSpans: [{ scopeSpans: [{ spans }] }] }, "a".repeat(32));
  assert.equal(trace.spans.length, 300);
  assert.equal(trace.truncated, true);
  assert.equal(trace.spans[0].status, 503);
  assert.equal(trace.spans[0].error, true);
  assert.equal(trace.durationMs, 50);
});

test("slow API alert pagination limits query size and protects cursor format", async t => {
  let seen;
  t.mock.method(SystemLog, "find", query => {
    seen = query;
    return {
      sort() {
        return {
          limit(n) {
            assert.equal(n, 3);
            return { lean: async () => [] };
          }
        };
      }
    };
  });
  await assert.rejects(monitor.alerts({ limit: 2, cursor: "unexpected" }), { statusCode: 400 });
  const cursor = Buffer.from(JSON.stringify({ time: new Date().toISOString(), id: "a".repeat(24) })).toString(
    "base64url"
  );
  const result = await monitor.alerts({ limit: 2, cursor });
  assert.deepEqual(result, { items: [], cursor: null });
  assert.equal(seen.message, "tracing.slow_api");
  assert.equal(seen.$or[1]._id.$lt.toHexString(), "a".repeat(24));
});
test("Change timeline resolves dynamic messages in both admin languages", () => {
  const i18n = require("../../services/i18n");
  const en = require("../../locales/change-timeline/en.json").messages;
  const vi = require("../../locales/change-timeline/vi.json").messages;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(vi).sort());
  for (const [lang, catalog] of Object.entries({ en, vi })) {
    for (const [key, value] of Object.entries(catalog)) {
      assert.ok(value.trim());
      assert.equal(i18n.translate(lang, "nc." + key), value);
    }
  }
});

test("Change timeline rejects unsupported filters and counts source limits independently", async t => {
  const view = require("../../services/changeTimeline");
  const readers = require("../../services/changeTimelineSources");
  const flag = require("../../models/FeatureFlag");
  const req = { user: { role: "admin" } };
  for (const input of [
    { to: "invalid" },
    { minutes: "61" },
    { requestId: { $gt: "" } },
    { host: ["east"] },
    { host: "east/1" },
    { source: "admin" },
    { to: String(Date.now() + 120000) }
  ])
    await assert.rejects(view.snapshot(req, input), { statusCode: 400 });
  t.mock.method(flag, "findOne", () => ({
    select() {
      return this;
    },
    maxTimeMS() {
      return this;
    },
    async lean() {
      return null;
    }
  }));
  const end = Date.now();
  for (const source of Object.keys(readers)) {
    if (source === "MAX") continue;
    t.mock.method(readers, source, async () => {
      if (source === "logs")
        return Array.from({ length: readers.MAX + 1 }, (_, i) => ({
          time: end - i,
          level: "warn",
          releaseSha: "short"
        }));
      if (source === "deployments") throw Error("private");
      return [];
    });
  }
  const result = await view.snapshot(req, { minutes: "15", to: String(end) });
  assert.equal(result.from, end - 900000);
  assert.equal(result.events.length, readers.MAX);
  assert.ok(result.events.every(x => x.sha === null));
  const status = k => result.sources.find(x => x.source === k).status;
  assert.equal(status("logs"), "limited");
  assert.equal(status("deployments"), "unavailable");
  assert.equal(status("capacity"), "empty");
  assert.doesNotMatch(JSON.stringify(result), /private/);
});
