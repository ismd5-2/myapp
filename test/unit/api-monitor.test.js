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

test("API monitor redacts secrets, preserves shape, caps large responses", () => {
  const item = monitor.safePreview({
    token: "very-private",
    accessToken: "jwt",
    passwordHash: "hash",
    email: "name@example.invalid",
    notes: "very private note",
    value: "Private customer contact in a generic field",
    metadata: { title: "Okay", secret: "no", records: Array.from({ length: 7 }, (_, i) => ({ n: i })) },
    message: "x".repeat(1000)
  });
  assert.equal(item.token, "[redacted]");
  assert.equal(item.accessToken, "[redacted]");
  assert.equal(item.passwordHash, "[redacted]");
  assert.equal(item.email, "[redacted]");
  assert.equal(item.message, "[string:1000]", "free-text response values must not expose PII");
  assert.equal(item.notes, "[redacted]");
  assert.match(item.value, /^\[string:/);
  assert.ok(!JSON.stringify(item).includes("Private customer contact"));
  assert.equal(item.metadata.secret, "[redacted]");
  assert.equal(item.metadata.records.type, "array");
  assert.equal(item.metadata.records.count, 7);
  assert.equal(item.metadata.records.sample.length, 3);
  assert.ok(item.message.length < 170);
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
    assert.deepEqual(historyOff, { items: [], nextCursor: null, recording: false });
    await monitor.updateSettings({ record: true });
    assert.equal((await fetch(base + "/api/shop/products")).status, 200);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(eventWrites, 1);
    const entry = events[0];
    assert.equal(entry.statusCode, 200);
    assert.equal(entry.actor.id, "507f1f77bcf86cd799439011");
    assert.equal(entry.response.data.records.sample[0].password, "[redacted]");
    assert.ok(!JSON.stringify(entry).includes("private-token"), "query strings must never be recorded");
    assert.equal((await monitor.history({})).items.length, 1);
    await monitor.updateSettings({ record: false });
    assert.equal((await fetch(base + "/api/shop/products")).status, 200);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(eventWrites, 1);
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
