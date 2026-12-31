"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const policy = require("../../services/egress/policy");
const store = require("../../services/egress/store");
const uri = process.env.UI3_CRON_MONGO_URI || process.env.MONGO_URI || "";
test(
  "outbound policy protects credentials, serializes edits, fences probes and bounds history",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:(?:27017|37099)\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async t => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_outbound"));
    const db = mongoose.connection.db;
    t.after(async () => {
      await db.dropDatabase();
      await mongoose.disconnect();
    });
    await db.dropDatabase();
    const before = await store.load();
    assert.deepEqual(policy.select(before, "cron"), [null]);
    const row = {
      type: "http",
      name: "test",
      enabled: true,
      host: "proxy.example.org",
      port: 80,
      username: "user",
      password: "only-in-test"
    };
    const saved = await store.write({ revision: 0, action: "profile", row });
    const profile = saved.profiles[0];
    assert.equal(JSON.stringify(policy.view(saved)).includes(row.password), false);
    const value = await db.collection("outboundpolicies").findOne({ _id: "active" });
    assert.equal(JSON.stringify(value).includes(row.password), false);
    assert.match(value.secretEncrypted, /^v[12]\./);
    const rule = { scope: "cron", target: profile.id, mode: "strict" };
    const edits = await Promise.allSettled([1, 2].map(() => store.write({ revision: 1, action: "rule", row: rule })));
    assert.equal(edits.filter(r => r.status === "fulfilled").length, 1);
    const updated = await store.load();
    assert.equal(updated.revision, 2);
    assert.equal(policy.select(updated, "cron")[0].id, profile.id);
    const lease = await store.claim(profile, false);
    assert.ok(lease);
    assert.equal(await store.claim(profile, true), null);
    assert.equal(await store.report({ ...lease, until: lease.until - 1 }, { ok: false }), false);
    assert.equal(await store.report(lease, { ok: true, ms: 8 }), true);
    assert.equal(await store.claim(profile, false), null);
    assert.equal((await store.statuses([profile]))[profile.id].ms, 8);
    for (let i = 0; i < 260; i++) store.event("cron", profile.id, Date.now(), true, 200, i, 1);
    await store.flush();
    const logs = await store.recent();
    assert.equal(logs.length, 250);
    assert.equal(logs[0].up, 259);
    await db
      .collection("outboundpolicies")
      .updateOne({ _id: "active" }, { $set: { version: "invalid", secretEncrypted: "invalid" } });
    await assert.rejects(store.load());
  }
);

const admin = require("../../services/egress/admin");
const monitor = require("../../services/egress/monitor");
const transport = require("../../services/egress/transport");
const audit = require("../../services/audit");
const cipher = require("../../services/secretCrypto");
const crypto = require("node:crypto");
const fixture = {
  type: "http",
  name: "Đà Nẵng",
  enabled: true,
  host: "proxy.example.org",
  port: 8080,
  username: "test",
  password: "fictional-credential"
};
const isolated = {
  skip: !/^mongodb:\/\/127\.0\.0\.1:(?:27017|37099)\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
};
async function database(t, suffix) {
  await mongoose.connect(uri.replace(/app_ci$/, "app_ci_outbound_" + suffix));
  const db = mongoose.connection.db;
  t.after(async () => {
    await db.dropDatabase();
    await mongoose.disconnect();
  });
  await db.dropDatabase();
  return db;
}
test("concurrent legacy migration preserves credentials and references, edits only one document", isolated, async t => {
  const db = await database(t, "transfer");
  let before = policy.change(policy.empty(), "profile", fixture);
  const p = before.profiles[0];
  before = policy.change(before, "group", { name: "backup", strategy: "priority", members: [p.id] });
  before = policy.change(before, "rule", { scope: "cron", target: before.groups[0].id, mode: "strict" });
  delete before.maxActiveVpn;
  const old = {
    _id: "active",
    revision: before.revision,
    version: crypto.randomUUID(),
    secretEncrypted: cipher.encrypt(JSON.stringify(before))
  };
  await db.collection("outboundpolicies").insertOne(old);
  await db
    .collection("outboundstate")
    .insertOne({ _id: p.id, generation: p.generation, health: { ok: true, ip: "8.8.8.8", ms: 20 } });
  const copies = await Promise.all(Array.from({ length: 4 }, () => store.load()));
  for (const state of copies) {
    assert.equal(state.revision, before.revision);
    assert.equal(state.maxActiveVpn, 6);
    assert.equal(policy.select(state, "cron")[0].id, p.id);
    assert.equal(state.profiles[0].password, undefined);
  }
  const route = await store.load({ scope: "cron" });
  assert.equal((await store.hydrate(policy.select(route, "cron")))[0].password, fixture.password);
  assert.equal((await store.statuses([p]))[p.id].ms, 20);
  const calls = [];
  t.mock.method(store, "hydrate", async rows => {
    calls.push(rows.map(p => p.id));
    throw Error("fixture read failure");
  });
  const agent = await transport.agent("cron", true, AbortSignal.timeout(2000));
  assert.equal(calls.length, 0);
  await assert.rejects(transport.fetchJSON("https://8.8.8.8/", {}, agent), /unavailable/);
  assert.deepEqual(calls, [[p.id]]);
  store.hydrate.mock.restore();
  const first = await db.collection("outboundprofiles").findOne({ _id: p.id });
  assert.equal(await db.collection("outboundprofiles").countDocuments(), 1);
  assert.equal(await db.collection("outboundroutes").countDocuments(), 2);
  assert.ok(!JSON.stringify(first).includes(fixture.password));
  assert.ok(!JSON.stringify(first).includes(fixture.host));
  const saved = await store.write({
    revision: before.revision,
    action: "profile",
    row: { ...fixture, name: "London" }
  });
  assert.equal((await db.collection("outboundprofiles").findOne({ _id: p.id })).secretEncrypted, first.secretEncrypted);
  const renamed = await store.write({
    revision: saved.revision,
    action: "profile",
    row: { ...policy.publicProfile(p), name: "Hà Nội" }
  });
  assert.equal((await store.hydrate([renamed.profiles[0]]))[0].password, fixture.password);
  await assert.rejects(store.hydrate([p]), /conflict/);
  await assert.rejects(store.write({ revision: renamed.revision, action: "delete", row: { id: p.id } }), /inUse/);
  const other = saved.profiles[1];
  await db.collection("cronjobs").insertOne({ request: { outbound: other.id } });
  await assert.rejects(store.write({ revision: renamed.revision, action: "delete", row: { id: other.id } }), /inUse/);
  assert.equal((await store.load()).revision, renamed.revision);
  await db.collection("cronjobs").deleteMany({});
  await store.write({ revision: renamed.revision, action: "delete", row: { id: other.id } });
  assert.equal(await db.collection("outboundprofiles").countDocuments(), 1);
  await db.collection("outboundroutes").deleteOne({ _id: "cron" });
  await db.collection("outboundpolicies").updateOne({ _id: "active" }, { $set: { version: crypto.randomUUID() } });
  await assert.rejects(store.load({ scope: "cron" }), /unavailable/);
});

test(
  "Mongo inventory exceeds one BSON document and exports only enabled VPNs",
  { ...isolated, timeout: 120000 },
  async t => {
    const db = await database(t, "inventory");
    let state = await store.write({ revision: 0, action: "settings", row: { maxActiveVpn: 1 } });
    const conf = "client\ndev tun\nproto udp\nremote vpn.example.org 1194\n<ca>\nQUJD\n</ca>\n#" + "z".repeat(64000);
    const row = { type: "openvpn", conf, enabled: true };
    const race = await Promise.allSettled(
      ["A", "B"].map(name => store.write({ revision: 1, action: "profile", row: { ...row, name } }))
    );
    assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
    state = await store.load();
    assert.equal(policy.activeVpn(state), 1);
    await assert.rejects(
      store.write({ revision: state.revision, action: "profile", row: { ...row, name: "C" } }),
      /vpnLimit/
    );
    state = await store.write({ revision: state.revision, action: "settings", row: { maxActiveVpn: null } });
    for (let i = 1; i <= 201; i++) {
      state = await store.write({
        revision: state.revision,
        action: "profile",
        row: { ...row, name: "Hà Nội " + i, enabled: i <= 7 }
      });
    }
    const [stats] = await db
      .collection("outboundprofiles")
      .aggregate([{ $group: { _id: null, total: { $sum: { $bsonSize: "$$ROOT" } } } }])
      .toArray();
    assert.ok(stats.total > 16 * 1024 * 1024);
    const head = await db.collection("outboundpolicies").findOne({ _id: "active" });
    assert.ok(head.secretEncrypted.length < 1000);
    const exported = [];
    for await (const p of store.vpnProfiles()) exported.push(p);
    assert.equal(exported.length, 8);
    assert.ok(exported.every(p => p.enabled && p.conf === conf && p.token));
    const pipe = require("node:child_process").spawnSync(process.execPath, ["scripts/vpn-profiles.js", "--host-pipe"], {
      env: { ...process.env, MONGO_URI: uri.replace(/app_ci$/, "app_ci_outbound_inventory") },
      encoding: "utf8",
      timeout: 15000
    });
    assert.equal(pipe.status, 0);
    assert.deepEqual(
      JSON.parse(pipe.stdout).map(p => p.id),
      exported.map(p => p.id)
    );
    const last = await admin.page("profiles", { page: "5", limit: "50" });
    assert.equal(last.total, 202);
    assert.equal(last.items.length, 2);
    const found = await admin.page("profiles", { q: "ha noi 201" });
    assert.equal(found.total, 1);
    assert.equal(found.items[0].name, "Hà Nội 201");
    assert.equal((await admin.page("profiles", { status: "enabled" })).total, 8);
    assert.equal((await admin.page("choices", { members: "1", q: "ha noi 201" })).items[0].id, found.items[0].id);
    const overview = await admin.overview();
    assert.equal(overview.profiles.length, 5);
    assert.equal(overview.total, 202);
    assert.equal(overview.maxActiveVpn, null);
    assert.doesNotMatch(
      JSON.stringify([overview, last, found]),
      /"(?:conf|token|generation|password|apiKey|secretEncrypted)":/
    );
    await assert.rejects(admin.page("profiles", { page: "0" }), /invalid/);
    await assert.rejects(admin.page("profiles", { limit: "999" }), /invalid/);
    await assert.rejects(admin.page("profiles", { q: { $ne: 1 } }), /invalid/);
    const members = state.profiles.map(p => p.id);
    for (let i = 0; i < 18; i++)
      state = await store.write({
        revision: state.revision,
        action: "group",
        row: { name: "group-" + i, strategy: "priority", members }
      });
    for (let i = 0; i < 87; i++)
      state = await store.write({
        revision: state.revision,
        action: "rule",
        row: { scope: "addon:service-" + i, target: state.groups[17].id, mode: "failover" }
      });
    const secondPage = await admin.page("groups", { page: "2", limit: "10" });
    assert.equal(secondPage.items.length, 8);
    assert.equal(secondPage.items[0].memberNames.length, 5);
    assert.equal(secondPage.items[0].memberCount, 202);
    assert.deepEqual((await admin.group(secondPage.items[0].id)).item.members, members);
    assert.equal((await admin.page("rules", { q: "service-86" })).items[0].name, "group-17");
    assert.equal((await admin.page("rules", { q: "group-17", limit: "10", page: "9" })).items.length, 7);
    await db.collection("outboundpolicies").updateOne({ _id: "active" }, { $set: { version: crypto.randomUUID() } });
    const reread = await store.load({ scope: "addon:service-86" });
    assert.equal(policy.select(reread, "addon:service-86").length, 8);
    assert.equal(reread.groups.length, 1);
  }
);

test(
  "only consecutive scheduled tunnel failures disable a profile, retain strict rules and release its VPN slot",
  isolated,
  async t => {
    const db = await database(t, "monitor");
    const row = {
      name: "VPN",
      type: "openvpn",
      enabled: true,
      conf: "client\nremote vpn.example.org 1194\n<ca>\nQUJD\n</ca>"
    };
    let state = await store.write({ revision: 0, action: "profile", row });
    const id = state.profiles[0].id;
    state = await store.write({ revision: 1, action: "rule", row: { scope: "default", target: id, mode: "strict" } });
    const [p] = await store.hydrate(state.profiles);
    const collection = db.collection("outboundprofiles");
    const schedule = async signal => {
      await collection.updateOne({ _id: id }, { $set: { next: 0 } });
      return monitor.probe(p, "check", signal);
    };
    const audits = [];
    t.mock.method(audit, "record", async (_, entry) => audits.push(entry));
    let mode = "down";
    t.mock.method(transport, "fetchJSON", async () => {
      if (mode === "down")
        throw Object.assign(Error("not connected"), { tunnelFailed: true, i18nKey: "egress.connect" });
      if (mode === "provider") return { ok: false };
      return { ok: true, json: async () => ({ ip: "8.8.4.4" }) };
    });
    assert.equal((await schedule()).failures, 1);
    assert.equal((await monitor.probe(p, "test")).failures, 1);
    const signal = AbortSignal.abort();
    await schedule(signal);
    assert.equal((await store.statuses([p]))[id].failures, 1);
    assert.equal((await schedule()).failures, 2);
    mode = "provider";
    const outage = await schedule();
    assert.equal(outage.code, "egress.probeUnavailable");
    assert.equal(outage.failures, 0);
    mode = "down";
    assert.equal((await schedule()).failures, 1);
    mode = "ok";
    assert.equal((await schedule()).ok, true);
    assert.equal((await admin.page("profiles", { q: "8.8.4." })).total, 1);
    mode = "down";
    assert.equal((await schedule()).failures, 1);
    await assert.rejects(store.queue(1), /conflict/);
    assert.equal((await store.queue(state.revision)).queued, 1);
    await monitor.run(new AbortController().signal);
    assert.equal((await store.statuses([p]))[id].failures, 1);
    assert.equal((await schedule()).failures, 2);
    assert.equal((await schedule()).autoDisabled, true);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, "egress.autoDisable");
    const fresh = await store.load();
    assert.equal(fresh.revision, state.revision + 1);
    assert.equal(policy.activeVpn(fresh), 0);
    assert.equal(fresh.profiles[0].enabled, false);
    assert.deepEqual(fresh.rules, state.rules);
    assert.deepEqual(await store.due(Date.now(), 12), []);
    assert.equal(await store.claim(p, true), null);
    assert.equal((await admin.page("profiles", { status: "suspended" })).total, 1);
    assert.equal((await admin.overview()).autoDisabled, 1);
    await assert.rejects(transport.agent("cron", true), /unavailable/);
    const restored = await store.write({
      revision: fresh.revision,
      action: "profile",
      row: { ...policy.publicProfile(fresh.profiles[0]), enabled: true }
    });
    const [active] = await store.hydrate(restored.profiles);
    assert.equal(active.conf, row.conf);
    assert.equal((await admin.overview()).autoDisabled, 0);
    const lease = await store.claim(active, false);
    await store.write({
      revision: restored.revision,
      action: "profile",
      row: { ...policy.publicProfile(active), name: "Edited" }
    });
    assert.equal(await store.report(lease, { ok: false }), false);
    assert.equal(await store.disable(active, lease, { failures: 3 }), false);
    assert.equal((await store.load()).profiles[0].enabled, true);
  }
);

test(
  "admin routes paginate globally, require authentication for mutations and avoid credential disclosure",
  isolated,
  async t => {
    await database(t, "api");
    const express = require("express");
    const app = express();
    app.use(express.json());
    let role = "user",
      verified = false;
    app.use((req, res, next) => {
      req.user = { role };
      if (verified) {
        req.authSessionId = "fixture";
        req.adminAccessVerified = true;
        req.adminActionContext = { at: Date.now(), device: true };
      }
      res.apiSuccess = data => res.json(data);
      res.apiError = (status, key) => res.status(status).json({ key });
      next();
    });
    app.use("/api/admin/egress", require("../../routers/egress"));
    app.use((err, req, res, next) => res.apiError(err.statusCode || 500, err.i18nKey));
    const server = app.listen(0, "127.0.0.1");
    await require("node:events").once(server, "listening");
    t.after(() => new Promise(resolve => server.close(resolve)));
    const call = (path = "", body) =>
      fetch(
        "http://127.0.0.1:" + server.address().port + "/api/admin/egress" + path,
        body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}
      );
    t.mock.method(audit, "record", async () => {});
    t.mock.method(require("../../services/realtime"), "emitLocalPermission", () => {});
    t.mock.method(monitor, "schedule", () => {});
    assert.equal((await call("/profiles")).status, 403);
    role = "admin";
    assert.equal((await call("/checks", { revision: 0 })).status, 403);
    const create = { action: "profile", revision: 0, row: fixture };
    assert.equal((await call("", create)).status, 403);
    verified = true;
    assert.equal((await call("", create)).status, 200);
    const overview = await call();
    assert.equal(overview.headers.get("cache-control"), "no-store");
    assert.equal((await overview.json()).total, 1);
    const result = await (await call("/profiles?limit=1&page=1&q=da%20nang")).json();
    assert.equal(result.total, 1);
    assert.equal(result.items[0].configured, true);
    assert.equal(result.items[0].password, undefined);
    assert.equal(result.items[0].generation, undefined);
    assert.equal((await call("/profiles?limit=-1")).status, 400);
    assert.equal((await call("/checks", { revision: 0 })).status, 409);
    assert.equal((await call("/checks", { revision: 1 })).status, 200);
    assert.equal((await call("", { action: "settings", revision: 1, row: { maxActiveVpn: null } })).status, 200);
    assert.equal((await (await call()).json()).maxActiveVpn, null);
  }
);

test("migration rollback leaves the original encrypted document intact on a write collision", isolated, async t => {
  const db = await database(t, "rollback");
  const before = policy.change(policy.empty(), "profile", fixture);
  const old = {
    _id: "active",
    revision: before.revision,
    version: crypto.randomUUID(),
    secretEncrypted: cipher.encrypt(JSON.stringify(before))
  };
  await db.collection("outboundpolicies").insertOne(old);
  await db.collection("outboundprofiles").insertOne({ _id: before.profiles[0].id });
  await assert.rejects(store.load(), /unavailable/);
  assert.deepEqual(await db.collection("outboundpolicies").findOne({ _id: "active" }), old);
  await db.collection("outboundprofiles").deleteMany({});
  assert.equal((await store.load()).revision, 1);
});

test(
  "new outbound services survive direct mode, worker restarts and log rotation without changing the policy",
  isolated,
  async t => {
    const db = await database(t, "discovery");
    const scope = "weather-alerts";
    const rules = q => admin.page("rules", { q });
    const change = (revision, target) =>
      store.write({ revision, action: "rule", row: { scope, target, mode: "strict" } });
    const events = [];
    store.listen(() => events.push("changed"));
    t.after(() => store.listen(null));
    await assert.rejects(change(0, "direct"), /egress.invalid/);
    assert.equal((await rules("messenger")).items[0].scope, "facebook");
    assert.equal((await rules("weather")).total, 0);
    const first = await Promise.all(Array.from({ length: 10 }, () => transport.agent(scope, true)));
    assert.ok(first.every(a => a === undefined));
    assert.equal(events.length, 1);
    assert.equal(await db.collection("outboundroutes").countDocuments(), 0);
    assert.equal(await db.collection("outboundpolicies").countDocuments(), 0);
    assert.equal((await rules("weather alerts")).items[0].target, "inherit");

    // An existing caller that supplies no scope uses its own module, not the
    // target host or any of the URL's personal data.
    const request = t.mock.method(require("node:https"), "request", () => {
      throw Error("fixture");
    });
    await assert.rejects(require("../../services/analyticsIpInfo").lookup("8.8.8.8"), /ip_unavailable/);
    assert.equal(request.mock.callCount(), 1);
    const inventory = await db.collection("outboundstate").find({}).toArray();
    assert.deepEqual(inventory.map(v => v.scope).sort(), ["analytics-ip-info", scope]);
    assert.doesNotMatch(JSON.stringify(inventory), /ipinfo\.io|8\.8\.8\.8|https|\/services\//);
    for (let i = 0; i < 260; i++) store.event("cron", null, Date.now(), true, 200);
    await store.flush();
    const worker = require("node:child_process").execFileSync(
      process.execPath,
      [
        "-e",
        `const mongoose = require("mongoose");
    mongoose.connect(process.env.MONGO_URI)
      .then(() => require("./services/egress/store").services())
      .then(rows => process.stdout.write(JSON.stringify(rows)))
      .finally(() => mongoose.disconnect());`
      ],
      {
        encoding: "utf8",
        timeout: 15000,
        env: { ...process.env, MONGO_URI: uri.replace(/app_ci$/, "app_ci_outbound_discovery") }
      }
    );
    assert.deepEqual(JSON.parse(worker), ["analytics-ip-info", scope]);
    const overview = await admin.overview();
    assert.ok(overview.scopes.includes(scope));
    assert.equal(overview.revision, 0);
    assert.equal((await rules(scope)).total, 1);
    assert.equal((await rules("analytics ip info")).items[0].scope, "analytics-ip-info");

    const saved = await store.write({ revision: 0, action: "profile", row: { ...fixture, enabled: false } });
    const id = saved.profiles[0].id;
    await change(1, id);
    await assert.rejects(transport.agent(scope, true), /egress.unavailable/);
    assert.equal((await rules(scope)).items[0].name, fixture.name);
    await change(2, "inherit");
    assert.equal((await rules(scope)).items[0].target, "inherit");
    assert.equal(await transport.agent(scope, true), undefined);
    await store.write({ revision: 3, action: "rule", row: { scope: "analytics-ip-info", target: id, mode: "strict" } });
    await assert.rejects(require("../../services/analyticsIpInfo").lookup("1.1.1.1"), /ip_unavailable/);
    assert.equal(request.mock.callCount(), 1);
    await store.flush();
  }
);

test(
  "installed network addons appear once, inherit, retain overrides and share the crawler route",
  isolated,
  async t => {
    const db = await database(t, "addons");
    const addons = db.collection("addons");
    const entry = (_id, name, permissions = ["network:outbound"]) => ({
      _id,
      manifest: { name, permissions },
      enabled: false,
      settings: { secret: "never-return" }
    });
    await addons.insertMany([
      entry("demo-client", "Original"),
      entry("other-client", "Đọc thời tiết"),
      entry("offline-tools", "Offline", ["storage:own"]),
      entry("website-crawler", "Website Crawler"),
      entry("bad.scope", "Invalid")
    ]);
    await addons.updateOne({ _id: "demo-client" }, { $set: { "presentation.name": "Bản tin" } });
    const page = q => admin.page("rules", { q });
    const first = await page("ban tin");
    const scope = "addon:demo-client";
    assert.equal(first.revision, 0);
    assert.equal(first.total, 1);
    assert.equal(first.items[0].scope, scope);
    assert.equal(first.items[0].target, "inherit");
    const all = await page("");
    assert.doesNotMatch(JSON.stringify(all), /offline-tools|never-return|bad.scope|addon:website-crawler/);
    assert.equal(all.items.filter(r => r.scope === "crawler").length, 1);
    assert.equal((await admin.page("rules", { q: "client", page: "2", limit: "1" })).items[0].label, "Đọc thời tiết");

    const saved = await store.write({ revision: 0, action: "profile", row: { ...fixture, enabled: false } });
    const id = saved.profiles[0].id;
    const rule = (revision, scope, target) =>
      store.write({ revision, action: "rule", row: { scope, target, mode: "strict" } });
    await rule(1, "addon", id);
    await assert.rejects(transport.agent(scope, true), /unavailable/);
    await assert.rejects(transport.agent("crawler", true), /unavailable/);
    await rule(2, scope, "direct");
    assert.ok(await transport.agent(scope, true));
    await assert.rejects(transport.agent("addon:other-client", true), /unavailable/);
    assert.equal((await page("demo-client")).total, 1);
    await addons.deleteMany({});
    assert.equal((await page("demo-client")).items[0].target, "direct");
    assert.equal((await page("other-client")).total, 0);
    await addons.insertOne(entry("demo-client", "Updated client"));
    assert.equal((await page("demo-client")).items[0].label, "Updated client");
    await rule(3, scope, "inherit");
    assert.equal((await page("demo-client")).items[0].target, "inherit");
    await assert.rejects(transport.agent(scope, true), /unavailable/);
    await rule(4, "addon:website-crawler", "direct");
    const crawler = await page("crawler");
    assert.equal(crawler.total, 1);
    assert.equal(crawler.items[0].scope, "crawler");
    assert.equal(crawler.items[0].target, "direct");
    assert.ok(await transport.agent("crawler", true));
    await rule(5, "default", id);
    await assert.rejects(transport.agent("new-provider", true), /unavailable/);
    assert.equal((await page("new provider")).items[0].target, "inherit");
    await store.flush();
  }
);
