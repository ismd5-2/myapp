"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const access = require("../../services/realtimeApps/policy");
const manage = require("../../services/realtimeApps/manage");
const metrics = require("../../services/realtimeApps/metrics");
const bridge = require("../../services/realtimeApps/bridge");
const grants = require("../../services/permissionEngine");
const App = require("../../models/RealtimeApp");
const Sample = require("../../models/RealtimeSample");
const Policy = require("../../models/RealtimePolicy");
const appId = "10000000000001";
const owner = { _id: "account-a", role: "admin", status: "active" };

test("Realtime policy starts closed, rejects locked accounts and does not permit unverified directory requests", async t => {
  t.mock.method(Policy, "findById", () => ({ lean: async () => null }));
  assert.deepEqual(await access.policy(), { enabled: false, apps: 3, revision: 0 });
  assert.equal(access.permitted(owner), true);
  for (const patch of [
    { active: false },
    { archivedAt: new Date() },
    { status: "disabled" },
    { accountControl: { lockedUntil: new Date(Date.now() + 60000) } }
  ]) {
    assert.equal(access.permitted({ ...owner, ...patch }), false);
  }
  assert.equal(await bridge.resolve({ by: "ownerId", value: appId }), null);
  assert.equal(await bridge.resolve({ by: "appId", value: { $ne: null } }), null);
  await assert.rejects(bridge.live(Array(501).fill(appId)));
  await assert.rejects(manage.create({ user: owner, body: { name: "one" } }));
});
test("Only fresh managed hosts with recent TLS evidence default to enabled", async t => {
  const file = require.resolve("../../services/realtimeApps/policy");
  const cached = require.cache[file];
  const env = { ...process.env };
  t.after(() => {
    require.cache[file] = cached;
    for (const name of ["QRT_MANAGED", "REALTIME_APPS_HOST"]) {
      if (env[name] === undefined) delete process.env[name];
      else process.env[name] = env[name];
    }
  });
  process.env.REALTIME_APPS_HOST = "rt.example.com";
  process.env.QRT_MANAGED = "1";
  delete require.cache[file];
  const managed = require(file);
  let saved = null;
  t.mock.method(Policy, "findById", () => ({ lean: async () => saved }));
  const fs = require("node:fs");
  const stat = fs.statSync;
  const receipt = { uid: 0, isFile: () => true, mtimeMs: Date.now() };
  t.mock.method(fs, "statSync", (path, ...args) => {
    if (path === "/run/realtime-ops/ready") return receipt;
    return stat(path, ...args);
  });
  assert.equal((await managed.policy()).enabled, true);
  saved = { enabled: false, revision: 1 };
  assert.equal((await managed.policy()).enabled, false);
  saved = null;
  receipt.mtimeMs -= 1000000;
  assert.equal((await managed.policy()).enabled, false);
  receipt.mtimeMs = Date.now();
  receipt.uid = 1000;
  assert.equal((await managed.policy()).enabled, false);
  receipt.uid = 0;
  delete process.env.QRT_MANAGED;
  assert.equal((await managed.policy()).enabled, false);
});

test("Realtime owner scope and output are independent of user-supplied identity", () => {
  assert.deepEqual(manage.find(owner, appId), { ownerId: owner._id, appId });
  assert.throws(() => manage.find(owner, "unknown"));
  const row = { appId, ownerId: owner._id, secret: "never", secretEncrypted: "never", reason: "internal" };
  for (const admin of [false, true]) {
    const out = manage.view(row, admin);
    assert.equal(JSON.stringify(out).includes("never"), false);
    assert.equal("reason" in out, admin);
    assert.equal("ownerId" in out, admin);
  }
  const indexes = App.schema.indexes();
  for (const key of [{ ownerId: 1, slot: 1 }, { appId: 1 }, { key: 1 }])
    assert.ok(indexes.some(([k, opt]) => opt.unique && JSON.stringify(k) === JSON.stringify(key)));
});
test("Realtime permissions split operational actions from application management", () => {
  const grant = (method, path) =>
    grants.forRequest({ method, originalUrl: "/api/admin/realtime/" + path, url: "/api/admin/realtime/" + path });
  assert.equal(grant("GET", "apps"), "api.read");
  assert.equal(grant("POST", "apps/" + appId), "api.write");
  for (const path of ["policy", "service"]) assert.equal(grant("POST", path), "system.write");
});
test("Realtime origins are exact and limits are positive integers", () => {
  assert.deepEqual(manage.originsOf(["https://shop.test", "https://shop.test"]), ["https://shop.test"]);
  for (const origin of ["*", "http://shop.test", "https://shop.test/path", "https://user@shop.test", "null"])
    assert.throws(() => manage.originsOf([origin]));
  for (const n of [0, -2, 1.5, "1", 501]) assert.throws(() => manage.limit("connections", n));
  assert.equal(manage.limit("channels", 10), 10);
});
test("Realtime counters distinguish channel deliveries and deduplicate durable samples", async t => {
  const samples = [],
    notifications = [];
  const boot = randomUUID();
  t.mock.method(App, "find", () => ({ select: () => ({ lean: async () => [{ appId, ownerId: owner._id }] }) }));
  t.mock.method(Sample, "aggregate", async () => [{ _id: appId, counter: { events: 2, deliveries: 3 } }]);
  t.mock.method(Sample, "bulkWrite", async writes => samples.push(writes[0].updateOne.update));
  metrics.init((id, message) => notifications.push({ id, message }));
  const row = {
    id: appId,
    connected: 4,
    events: 3,
    deliveries: 6,
    inBytes: 64,
    outBytes: 220,
    rejections: 1,
    signature: 1,
    quota: 0,
    invalid: 0,
    unavailable: 0
  };
  const heartbeat = { boot, usage: [row], active: [appId + ".1"] };
  for (let i = 0; i < 2; i++) {
    metrics.ingest(heartbeat, []);
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(samples.length, 1);
  assert.equal(samples[0].$inc.events, 1);
  assert.equal(samples[0].$inc.deliveries, 3);
  assert.equal(samples[0].$max.peak, 4);
  assert.equal(notifications[0].id, owner._id);
  assert.equal(metrics.forApp(appId).revoking, true);
  assert.equal(metrics.delta({ events: 1 }, { events: 2 }).events, 0);
  assert.throws(() => metrics.ingest({ ...heartbeat, usage: [{ ...row, events: -1 }] }, []));
});

test("Pusher templates separate admin controls and account actions in both languages", async () => {
  const ejs = require("ejs");
  for (const lang of ["vi", "en"]) {
    const dict = require("../../locales/" + lang + ".json");
    const t = key => key.split(".").reduce((value, name) => value[name], dict);
    const render = (staff, operate) =>
      ejs.renderFile("views/themes/default/realtime/panel.ejs", { staff, write: false, operate, t });
    const account = await render(false, false);
    const reader = await render(true, false);
    const operator = await render(true, true);
    for (const html of [account, reader, operator]) {
      assert.equal(t("rt.title"), "Pusher");
      assert.deepEqual(
        [...html.matchAll(/data-hours="(\d+)"/g)].map(m => Number(m[1])),
        [1, 24, 168]
      );
      assert.match(html, /data-rt-plots/);
    }
    assert.match(account, /Pusher<\/h1>/);
    assert.doesNotMatch(reader, /<h1/);
    assert.match(account, /data-rt-new/);
    assert.doesNotMatch(account, /data-rt-ops|data-reauth-scope/);
    assert.doesNotMatch(reader, /data-rt-new|data-rt-ops/);
    assert.match(operator, /data-rt-ops/);
    assert.match(operator, /data-reauth-scope="admin"/);
  }
});
