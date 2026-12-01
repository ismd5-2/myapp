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
      return events.filter(e => !filter.method || e.method === filter.method);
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
    assert.equal((await monitor.history({})).items.length, 1);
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
