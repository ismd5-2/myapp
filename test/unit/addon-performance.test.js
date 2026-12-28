"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const Addon = require("../../models/Addon");
const AddonLock = require("../../models/AddonLock");
const config = require("../../services/config");
const metrics = require("../../services/addons/performance");
const example = require("../../services/addons/example");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const admin = { role: "admin", id: "a".repeat(24) };
const user = { role: "user", id: "b".repeat(24) };

function inventory(t, docs, missing = false) {
  let scope = "off";
  const get = config.get;
  t.mock.method(config, "get", (key, value) => (key === "addon_performance_scope" ? scope : get(key, value)));
  metrics.start({}, user);
  scope = "admin";
  t.mock.method(Addon, "find", () => ({
    select() {
      return this;
    },
    sort() {
      return this;
    },
    limit(n) {
      return { lean: async () => docs.slice(0, n) };
    }
  }));
  for (const model of ["AddonData", "AddonPackage", "AddonPublicShare"])
    t.mock.method(require("../../models/" + model), "aggregate", () => ({
      option: async opts => {
        assert.ok(opts.maxTimeMS > 0);
        if (missing && model === "AddonData") throw new Error("private source unavailable");
        return [];
      }
    }));
  return value => {
    scope = value;
  };
}

test("nearest rank over recent samples, exact totals, expiry, revision and scope changes", async t => {
  const doc = { _id: "quick", digest: "d1", manifest: { version: "1.0.0" } };
  const set = inventory(t, [doc]);
  let now = 6000000,
    time = 0;
  t.mock.method(Date, "now", () => now);
  t.mock.method(performance, "now", () => time);
  const read = async () => (await metrics.snapshot()).items[0];
  assert.equal(metrics.start(doc, user), null);
  const refused = metrics.start(doc, admin);
  refused.rejectCapacity();
  refused.finish(true);
  refused.finish(false);
  const empty = await read();
  assert.deepEqual([empty.capacityRejected, empty.calls, empty.errors, empty.samples, empty.p95Ms], [1, 0, 0, 0, null]);
  for (let i = 1; i <= 20; i++) {
    const m = metrics.start(doc, admin);
    m.resource({ cpuMicros: 10, maxRSS: 10000 });
    time += i;
    m.finish(i === 4);
    m.finish(true);
  }
  const first = await read();
  assert.deepEqual([first.calls, first.errors, first.errorPercent, first.p95Ms], [20, 1, 5, 19]);
  assert.equal(first.peakRssBytes, null);
  assert.equal(first.meanCpuMs, null);
  for (let i = 0; i < 2048; i++) {
    const m = metrics.start(doc, admin);
    time += 2;
    m.finish(false);
  }
  const capped = await read();
  assert.deepEqual([capped.calls, capped.samples, capped.p95Ms, capped.errors], [2068, 2048, 2, 1]);
  now += 14 * 60000;
  metrics.start(doc, admin).finish(true);
  now += 60000;
  const later = await read();
  assert.deepEqual([later.calls, later.samples, later.errorPercent], [1, 1, 100]);
  assert.equal(later.capacityRejected, 0);
  const pending = metrics.start(doc, admin);
  doc.digest = "d2";
  assert.equal((await read()).calls, 0);
  metrics.start(doc, admin).finish(false);
  pending.finish(true);
  assert.equal((await read()).errors, 0);
  set("off");
  assert.equal(metrics.start(doc, admin), null);
  assert.deepEqual(await metrics.snapshot(), { scope: "off", items: [] });
  set("all");
  metrics.start(doc, user).finish(false);
  assert.equal((await read()).calls, 1);
  set("invalid");
  assert.equal(metrics.start(doc, user), null);
});

test("missing sources, partial child reports and idle addons stay distinct from zero", async t => {
  const doc = { _id: "separate", digest: "d3", manifest: { version: "1.0.0", native: { execution: "process" } } };
  const docs = [];
  inventory(t, docs, true);
  assert.deepEqual((await metrics.snapshot()).items, []);
  docs.push(doc);
  for (const usage of [{ cpuMicros: 12340, maxRSS: 12 }, { cpuMicros: -2, maxRSS: Infinity }, undefined]) {
    const m = metrics.start(doc, admin);
    m.resource(usage);
    m.finish(!usage);
  }
  const r = await metrics.snapshot();
  const [item] = r.items;
  assert.deepEqual([item.calls, item.measured, item.meanCpuMs, item.peakRssBytes], [3, 1, 12.34, 12288]);
  assert.equal(item.packageBytes, null);
  assert.equal(item.dataBytes, null);
  assert.doesNotMatch(JSON.stringify(r), /private|secret|digest|d3"|owner/);
  for (let i = 0; i < 256; i++) docs.push({ ...doc, _id: "item-" + i });
  const limited = await metrics.snapshot();
  assert.equal(limited.limited, true);
  assert.equal(limited.items.length, 256);
});

test("worker and process calls use the real runners, excluding authorization and lifecycle checks", async t => {
  const docs = [];
  const set = inventory(t, docs);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "addon-metrics-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.mock.method(require("../../services/addons/replicas"), "ensure", async doc => path.join(root, doc._id));
  t.mock.method(require("../../services/commerceAccess"), "enforce", async () => {});
  for (const name of ["exists", "deleteOne", "create"]) t.mock.method(AddonLock, name, async () => null);
  t.mock.method(Addon, "findById", async id => docs.find(d => d._id === id));
  t.mock.method(require("../../services/addons/i18n"), "bundle", async () => ({}));
  t.mock.method(require("../../services/addons/governance"), "markHealthy", async () => {});
  for (const [id, code] of [
    ["internet-toolbox", "exports.handle=async request=>({ok:request.body.ok})"],
    ["process-probe", "module.exports=()=>({api:async request=>({ok:request.body.ok})})"]
  ]) {
    const manifest = await example.manifest(id);
    const doc = { _id: id, digest: "c".repeat(64), manifest, enabled: true };
    docs.push(doc);
    const dir = path.join(root, id);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, manifest.native?.entry || manifest.entry), code);
    if (manifest.native) {
      await assert.rejects(manager.execute(id, { user, body: { ok: true } }), { statusCode: 404 });
      await require("../../services/addons/processRunner").run(dir, manifest, {}, { phase: "validate" });
    }
    assert.deepEqual(await manager.execute(id, { user: admin, body: { ok: true } }), { ok: true });
  }
  const { items } = await metrics.snapshot();
  const worker = items.find(i => i.mode === "worker"),
    child = items.find(i => i.mode === "process");
  assert.deepEqual([worker.calls, worker.errors, worker.measured, worker.peakRssBytes], [1, 0, 0, null]);
  assert.deepEqual([child.calls, child.errors, child.measured], [1, 0, 1]);
  assert.ok(child.peakRssBytes > 0 && child.meanCpuMs > 0);
  set("off");
  assert.deepEqual(await manager.execute("internet-toolbox", { user: admin, body: { ok: false } }), { ok: false });
  assert.equal((await metrics.snapshot()).scope, "off");
});

test("native external requests rank a delayed handler first and settle once on failure or disconnect", async t => {
  const docs = [];
  const set = inventory(t, docs);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "native-metrics-"));
  t.after(async () => {
    for (const doc of docs) await native.unload(doc._id);
    await fs.rm(root, { recursive: true, force: true });
  });
  t.mock.method(manager, "directory", id => path.join(root, id));
  t.mock.method(require("../../services/addons/replicas"), "ensure", async () => {});
  t.mock.method(require("../../services/commerceAccess"), "enforce", async () => {});
  t.mock.method(AddonLock, "exists", async () => false);
  for (const id of ["developer-toolbox", "url-shortener"]) {
    const manifest = await example.manifest(id);
    const doc = { _id: id, digest: "b".repeat(64), manifest, enabled: true };
    docs.push(doc);
    const dir = path.join(root, id);
    await fs.mkdir(dir);
    const entries = manifest.native.routes.map(r => JSON.stringify(r.export) + ":()=>null").join(",");
    await fs.writeFile(
      path.join(dir, manifest.native.entry),
      "module.exports=()=>({" +
        entries +
        ",externalApi(req,res,next){const done=()=>{if(req.fail)return next(new Error('fixture'));res.emit('finish');res.emit('close')};if(req.slow)setTimeout(done,65);else if(req.abort)res.emit('close');else done()}})"
    );
  }
  async function run(index, params) {
    const res = new (require("node:events").EventEmitter)();
    res.statusCode = params.status || 200;
    let done;
    const completed = new Promise(resolve => {
      done = resolve;
    });
    res.once("finish", done);
    res.once("close", done);
    await native.external(docs[index], { user: admin, ...params }, res, done);
    await completed;
  }
  await run(0, {});
  await run(0, { status: 422 });
  await run(0, { abort: true });
  await run(0, { fail: true });
  await run(1, { slow: true });
  const [slow, fast] = (await metrics.snapshot()).items;
  assert.equal(slow.id, docs[1]._id);
  assert.ok(slow.p95Ms >= 50);
  assert.deepEqual([slow.calls, slow.errors, fast.calls, fast.errors, fast.errorPercent], [1, 0, 4, 3, 75]);
  assert.equal(fast.peakRssBytes, null);
  set("off");
  await run(1, {});
  assert.equal((await metrics.snapshot()).scope, "off");
});

test("a successful worker result is counted as an error if the health write or lease release fails", async t => {
  const id = "internet-toolbox";
  const doc = { _id: id, digest: "e".repeat(64), manifest: await example.manifest(id), enabled: true };
  inventory(t, [doc]);
  let failure;
  for (const name of ["exists", "create"]) t.mock.method(AddonLock, name, async () => null);
  t.mock.method(AddonLock, "deleteOne", async filter => {
    if (filter.token && failure === "release") throw new Error("lease release failed");
  });
  t.mock.method(Addon, "findById", async () => doc);
  t.mock.method(Addon, "updateOne", async () => {});
  t.mock.method(require("../../services/commerceAccess"), "enforce", async () => {});
  t.mock.method(require("../../services/addons/replicas"), "ensure", async () => "/fixture");
  t.mock.method(require("../../services/addons/i18n"), "bundle", async () => ({}));
  t.mock.method(require("../../services/addons/runtime"), "run", async () => ({ ok: true }));
  t.mock.method(require("../../services/logger"), "error", () => {});
  const governance = require("../../services/addons/governance");
  t.mock.method(governance, "markHealthy", async () => {
    if (failure === "health") throw new Error("health write failed");
  });
  t.mock.method(governance, "markFailure", async () => ({ quarantined: false }));

  const invoke = () => manager.execute(id, { user: admin, body: {} });
  failure = "health";
  await assert.rejects(invoke(), { statusCode: 500 });
  const [first] = (await metrics.snapshot()).items;
  assert.deepEqual([first.calls, first.errors, first.errorPercent], [1, 1, 100]);
  failure = "release";
  await assert.rejects(invoke(), /lease release failed/);
  failure = null;
  assert.deepEqual(await invoke(), { ok: true });
  const [last] = (await metrics.snapshot()).items;
  assert.deepEqual([last.calls, last.errors, last.samples], [3, 2, 3]);
});
