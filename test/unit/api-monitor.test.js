const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const monitor = require("../../services/apiMonitor");
const Config = require("../../models/Config");
const Event = require("../../models/ApiMonitorEvent");

require("../../app")(); // Build the actual first-party Express router catalogue.
let setting = { record: false, disabled: [] };
let eventWrites = 0;
let events = [];
const original = {
  configFind: Config.findOne,
  configUpdate: Config.updateOne,
  configSet: Config.findOneAndUpdate,
  create: Event.create,
  find: Event.find
};
function stub() {
  Config.findOne = () => ({
    select() {
      return {
        async lean() {
          return { value: structuredClone(setting) };
        }
      };
    }
  });
  Config.findOneAndUpdate = async (_q, update) => {
    if (update.$set["value.record"] !== undefined) setting.record = update.$set["value.record"];
    return { value: structuredClone(setting) };
  };
  Config.updateOne = async (_q, update) => {
    if (update.$addToSet) {
      const id = update.$addToSet["value.disabled"];
      if (!setting.disabled.includes(id)) setting.disabled.push(id);
    }
    if (update.$pull) setting.disabled = setting.disabled.filter(x => x !== update.$pull["value.disabled"]);
    return { acknowledged: true };
  };
  Event.create = async value => {
    eventWrites++;
    events.push(value);
    return value;
  };
  Event.find = filter => ({
    select(fields) {
      this.fields = new Set(fields.split(" "));
      return this;
    },
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    maxTimeMS() {
      return this;
    },
    async lean() {
      const rows = events.filter(e => !filter.method || e.method === filter.method);
      return this.fields
        ? rows.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => this.fields.has(key))))
        : rows;
    }
  });
}
function restore() {
  Config.findOne = original.configFind;
  Config.updateOne = original.configUpdate;
  Config.findOneAndUpdate = original.configSet;
  Event.create = original.create;
  Event.find = original.find;
}

test("API monitor lists real routes and protects indispensable endpoints", () => {
  const routes = monitor.routes();
  assert.ok(routes.length >= 450, "real mounted router inventory");
  assert.equal(new Set(routes.map(x => x.id)).size, routes.length);
  for (const [method, path] of [
    ["GET", "/api/admin/core/api-monitor/overview"],
    ["POST", "/api/shop/checkout"],
    ["GET", "/api/core/v1/users"]
  ]) {
    const route = monitor.routeFor(method, path);
    assert.ok(route, method + " " + path);
  }
  assert.equal(monitor.protectedRoute("/api/admin/core/api-monitor/overview"), true);
  assert.equal(monitor.protectedRoute("/api/auth/login"), true);
  assert.equal(monitor.protectedRoute("/api/auth/forgot/password"), true);
  assert.equal(monitor.protectedRoute("/api/admin/core/permissions"), true);
  assert.equal(monitor.protectedRoute("/api/system/ready"), true);
  assert.equal(monitor.protectedRoute("/api/shop/checkout"), false);
  assert.ok(routes.every(x => x.path.startsWith("/api/")));
});

test("API detail snapshots retain actual JSON values and explicitly bound oversized diagnostics", () => {
  const input = {
    token: "visible-token",
    email: "name@example.invalid",
    value: "actual string",
    records: Array.from({ length: 7 }, (_, n) => ({ n })),
    html: "<img src=x onerror=attack()>"
  };
  assert.deepEqual(monitor.responseSnapshot(input), input);
  const large = monitor.responseSnapshot({ text: "x".repeat(300000) });
  assert.equal(large.truncated, true);
  assert.equal(large.type, "truncated-json");
  assert.ok(large.totalBytes > 262144);
  assert.ok(Buffer.byteLength(large.preview) <= 262144);
  const unicode = monitor.responseSnapshot({ text: "đ".repeat(200000) });
  assert.ok(Buffer.byteLength(unicode.preview) <= 262144);
  assert.equal(unicode.preview.endsWith("\ufffd"), false, "UTF8 preview must not split a character");
  assert.equal(monitor.categoryFor("/api/admin/wallets/123"), "wallet");
  assert.equal(monitor.categoryFor("/api/core/v1/addons/x/run"), "addons");
});

test("API monitor persists recording flag, guards protected routes and rejects bad toggles", async () => {
  stub();
  try {
    setting = { record: false, disabled: [] };
    assert.equal((await monitor.settings()).record, false);
    const readonly = monitor.routes().find(x => x.path === "/api/admin/core/api-monitor/settings");
    await assert.rejects(() => monitor.toggle(readonly.id, false), { statusCode: 403 });
    await assert.rejects(() => monitor.toggle("POST /api/non-existent-route", false), { statusCode: 404 });
    await assert.rejects(() => monitor.toggle("POST /api/shop/checkout", "false"), { statusCode: 400 });
    const checkout = "POST /api/shop/checkout";
    const off = await monitor.toggle(checkout, false, { _id: "actor" });
    assert.equal(off.enabled, false);
    assert.equal(monitor.routes().find(x => x.id === checkout).enabled, false);
    const on = await monitor.toggle(checkout, true, { _id: "actor" });
    assert.equal(on.enabled, true);
    assert.equal(setting.disabled.length, 0);
    await assert.rejects(() => monitor.updateSettings({ record: "true" }), { statusCode: 400 });
    assert.equal((await monitor.updateSettings({ record: true })).record, true);
    assert.equal((await monitor.updateSettings({ record: false })).record, false);
  } finally {
    restore();
  }
});

test("API monitor records zero history while OFF, preserves live HTTP status while ON", async () => {
  stub();
  let server;
  try {
    setting = { record: false, disabled: [] };
    await monitor.settings();
    const app = express();
    app.use((req, res, next) => {
      req.id = "monitor_req_test";
      req.traceId = "a".repeat(32);
      req.user = { _id: "507f1f77bcf86cd799439011", name: "Test User" };
      res.apiError = (code, message) => res.status(code).json({ status: false, code, message, data: null });
      next();
    });
    app.use(monitor.middleware, monitor.gate);
    app.get("/api/shop/products", (_req, res) =>
      res.json({ status: true, code: 200, message: "ok", data: { records: [{ password: "hide", id: 7 }] } })
    );
    app.get("/api/auth/login", (_req, res) => res.json({ status: true, data: { accessToken: "secret" } }));
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const response = await fetch(base + "/api/shop/products?query=private-token");
    assert.equal(response.status, 200);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(eventWrites, 0);
    const historyOff = await monitor.history({});
    assert.equal(historyOff.recording, false);
    assert.deepEqual(historyOff.items, []);
    await monitor.updateSettings({ record: true });
    assert.equal((await fetch(base + "/api/shop/products")).status, 200);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(eventWrites, 1);
    const entry = events[0];
    assert.equal(entry.statusCode, 200);
    assert.equal(entry.traceId, "a".repeat(32));
    assert.equal(entry.actor.id, "507f1f77bcf86cd799439011");
    assert.equal(entry.response.data.records[0].password, "hide");
    assert.ok(!JSON.stringify(entry).includes("private-token"), "query strings must never be recorded");
    const [summary] = (await monitor.history({ view: "summary" })).items;
    assert.equal(summary.traceId, entry.traceId);
    assert.equal(summary.statusCode, 200);
    assert.equal(summary.route, entry.route);
    for (const key of ["response", "ip", "actor", "source", "url", "message"]) assert.ok(!(key in summary));
    assert.deepEqual((await monitor.history({})).items[0].response, entry.response);
    await monitor.updateSettings({ record: false });
    assert.equal((await fetch(base + "/api/shop/products")).status, 200);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(eventWrites, 1);
    assert.equal((await monitor.history()).items.length, 1, "turning recording off must not hide retained records");
    await monitor.updateSettings({ record: true });
    const nested = express.Router();
    nested.get("/detail", (_req, res) => res.json({ status: true, data: { text: "actual nested response" } }));
    app.use("/api/nested-monitor", nested);
    await fetch(base + "/api/nested-monitor/detail?secret=not-recorded");
    await new Promise(resolve => setImmediate(resolve));
    const observed = events.at(-1);
    assert.equal(
      new URL(observed.url).pathname,
      "/api/nested-monitor/detail",
      "nested routers must not strip the original request path"
    );
    assert.equal(new URL(observed.url).port, String(server.address().port));
    assert.equal(new URL(observed.url).search, "");
    assert.equal(observed.response.data.text, "actual nested response");
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    restore();
  }
});

test("API Monitor auto-registers newly installed/updated Addons and retires removed entries", async () => {
  const addon = (id, version, digest, enabled = true) => ({
    _id: id,
    digest,
    enabled,
    manifest: { version }
  });
  const installed = addon("auto-installed-example", "1.0.0", "a".repeat(64));
  const activeId = "POST /api/addons/auto-installed-example/run";
  try {
    assert.equal(monitor.syncAddonCatalog([installed]), true);
    assert.equal(monitor.syncAddonCatalog([installed]), false, "unchanged registry must not re-broadcast");
    const created = monitor.routes().find(r => r.id === activeId);
    assert.ok(created);
    assert.equal(created.source, "addon");
    assert.equal(created.version, "1.0.0");
    assert.equal(created.enabled, true, "new endpoint defaults enabled");
    assert.equal(monitor.routeFor("POST", "/api/addons/auto-installed-example/run")?.id, activeId);
    assert.equal(monitor.syncAddonCatalog([addon(installed._id, "2.0.0", "b".repeat(64))]), true);
    assert.equal(monitor.routes().find(r => r.id === activeId).version, "2.0.0");
    assert.equal(
      monitor.syncAddonCatalog([addon(installed._id, "2.0.0", "c".repeat(64))]),
      true,
      "new package digest of the same version refreshes the catalog"
    );
    assert.equal(monitor.syncAddonCatalog([addon(installed._id, "2.0.0", "c".repeat(64), false)]), true);
    assert.equal(
      monitor.routes().some(r => r.id === activeId),
      false,
      "disabled Addon must disappear from runnable endpoints"
    );
    assert.equal(monitor.syncAddonCatalog([installed]), true);
    assert.equal(monitor.routes().find(r => r.id === activeId).enabled, true);
    assert.equal(monitor.syncAddonCatalog([]), true, "uninstall updates the registry");
    assert.equal(
      monitor.routes().some(r => r.id === activeId),
      false
    );
    assert.equal(
      monitor.routes().some(r => r.id === "POST /api/addons/:id/run"),
      true
    );
  } finally {
    monitor.syncAddonCatalog([]);
  }
});

const probe = require("../../services/journeyProbe");
const { isBot } = require("../../services/trafficClassification");

function journeyEnv(t, values) {
  const old = { ...process.env };
  for (const [k, v] of Object.entries(values))
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  t.after(() => {
    for (const k of Object.keys(values))
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
  });
}
const page = () => new Response("<html>login</html>", { headers: { "content-type": "text/html" } });

test("production journey stays local and read only, even with a test password configured", async t => {
  journeyEnv(t, { NODE_ENV: "production", JOURNEY_TEST_PASSWORD: "fixture-only" });
  const calls = [];
  t.mock.method(global, "fetch", async (url, options) => {
    calls.push(url);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.cookie, undefined);
    assert.ok(isBot(options.headers["user-agent"]));
    return url.endsWith("/login") ? page() : Response.json({ status: "ok" });
  });
  const r = await probe.probe({ port: 3210 });
  assert.equal(r.failed, null);
  assert.deepEqual(calls, ["http://127.0.0.1:3210/auth/login", "http://127.0.0.1:3210/api/system/health"]);
  assert.ok(r.steps.every(x => Number.isInteger(x.ms) && x.ms >= 0));
});

test("untrusted target or wrong test database never initiates a login", async t => {
  journeyEnv(t, { NODE_ENV: "test", JOURNEY_TEST_PASSWORD: "", MONGO_URI: "mongodb://127.0.0.1:27017/unrelated" });
  const http = t.mock.method(global, "fetch", async () => page());
  assert.equal((await probe.probe({ port: "1234/path" })).steps[0].code, "LISTENER");
  process.env.JOURNEY_TEST_PASSWORD = "fixture-only";
  const result = await probe.probe({ port: 3210 });
  assert.deepEqual([result.failed, result.steps[0].code], ["login", "TEST_DATABASE"]);
  assert.equal(http.mock.callCount(), 0);
});

test("HTTP, redirect, timeout and network errors stop at the right step without storing a response", async t => {
  journeyEnv(t, { JOURNEY_TEST_PASSWORD: "" });
  let problem;
  t.mock.method(global, "fetch", async url => {
    if (url.endsWith("/login")) return page();
    if (problem === "NETWORK") throw new TypeError("private-message");
    if (problem === "TIMEOUT") throw new DOMException("private-message", "TimeoutError");
    if (problem === "INVALID_RESPONSE") return new Response("private-message");
    if (problem === "UNHEALTHY") return Response.json({ status: "unavailable" });
    return new Response("private-message", { status: Number(problem.split("_")[1]) });
  });
  for (problem of ["HTTP_429", "HTTP_503", "HTTP_302", "NETWORK", "TIMEOUT", "INVALID_RESPONSE", "UNHEALTHY"]) {
    const r = await probe.probe({ port: 3100 });
    assert.equal(r.failed, "api");
    assert.deepEqual(
      r.steps.map(x => x.code),
      [null, problem]
    );
    assert.doesNotMatch(JSON.stringify(r), /private-message/);
  }
});

test("an incomplete HTML page, a response over budget and an interrupted check do not report success", async t => {
  journeyEnv(t, { JOURNEY_TEST_PASSWORD: "" });
  let mode;
  t.mock.method(global, "fetch", async () => {
    if (mode === "STOPPED") throw new DOMException("stopped", "AbortError");
    return new Response(mode === "RESPONSE_LIMIT" ? "a".repeat(2 * 1024 * 1024 + 1) : "not html", {
      headers: { "content-type": "text/html" }
    });
  });
  for (mode of ["INVALID_RESPONSE", "RESPONSE_LIMIT", "STOPPED"]) {
    const { steps, failed } = await probe.probe({ port: 3210 });
    assert.equal(failed, "page");
    assert.equal(steps.length, 1);
    assert.equal(steps[0].code, mode);
  }
});
