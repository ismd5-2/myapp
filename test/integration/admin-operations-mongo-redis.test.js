"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { createClient } = require("redis");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const createApp = require("../../app");
const services = require("../../services");
const ops = require("../../services/adminOperations");
const inspector = require("../../services/redisInspector");
const history = require("../../services/adminOperationHistory");
const db = require("../../services/databasePerformance");
const { httpClient, socketClient, until } = require("../helpers/core-client");

test(
  "AD1–AD6 real HTTP/socket ACL, Redis CAS/TTL/fencing, bounded history and Mongo shapes",
  { timeout: 120000 },
  async t => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    assert.match(process.env.REDIS_URL || "", /^redis:\/\/127\.0\.0\.1:6379(?:\/\d+)?$/);
    const dbName = "app_ci_admin_operations_20261101",
      prefix = "ad_" + crypto.randomBytes(6).toString("hex");
    process.env.REDIS_PREFIX = prefix;
    await mongoose.connect(process.env.MONGO_URI, { dbName, monitorCommands: true });
    await mongoose.connection.dropDatabase();
    await require("../../models/AdminOperationPreview").init();
    await require("../../models/AdminOperationHost").init();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const client = createClient({ url: process.env.REDIS_URL });
    client.on("error", () => {});
    await client.connect();
    const originalDefinitions = Object.fromEntries(
      Object.entries(ops.definitions).map(([name, value]) => [name, { ...value }])
    );
    const sockets = [];
    let server;
    const keys = [];
    const remember = suffix => {
      const key = prefix + ":" + suffix;
      keys.push(key);
      return key;
    };
    try {
      const users = await require("../../models/User").create([
        {
          name: "Operations Admin",
          username: prefix + "_admin",
          email: prefix + "@example.invalid",
          passwordHash: "unused",
          role: "admin"
        },
        {
          name: "Cache Reader",
          username: prefix + "_reader",
          email: prefix + "_reader@example.invalid",
          passwordHash: "unused",
          role: "user",
          permissions: { admin: ["cache.read"] }
        }
      ]);
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      const adminToken = (await services.auth.createSession(users[0], { get: () => "AD fixture", ip: "127.0.0.1" }))
        .token;
      const readerToken = (await services.auth.createSession(users[1], { get: () => "AD fixture", ip: "127.0.0.1" }))
        .token;
      const admin = await httpClient(base, adminToken),
        reader = await httpClient(base, readerToken);
      for (const namespace of [null, false, "", " "])
        assert.equal((await admin.request("/api/admin/core/cache/rebuild", "POST", { namespace })).status, 400);
      const namespace = "fixture-rebuild";
      services.cache.set(namespace, "old", true);
      let started, resume;
      const entered = new Promise(resolve => (started = resolve));
      const resumeReload = new Promise(resolve => (resume = resolve));
      services.cache.registerRebuilder(namespace, async () => {
        started();
        await resumeReload;
        services.cache.set(namespace, "new", true);
      });
      const previewPath = "/api/admin/core/cache/rebuild/preview";
      const rebuildPath = "/api/admin/core/cache/rebuild";
      assert.equal((await reader.request(previewPath, "POST", { namespace })).status, 403);
      const planResponse = await admin.request(previewPath, "POST", { namespace });
      assert.equal(planResponse.status, 200);
      const rebuildPlan = planResponse.payload.data;
      assert.deepEqual(rebuildPlan.groups, [{ name: namespace, entries: 1, reload: true }]);
      const input = { namespace, planId: rebuildPlan.id, revision: rebuildPlan.revision, background: false };
      assert.equal((await admin.request(rebuildPath, "POST", { ...input, revision: "stale" })).status, 409);
      assert.equal(services.cache.peek(namespace, "old"), true);
      const running = admin.request(rebuildPath, "POST", input);
      await Promise.race([
        entered,
        running.then(response => {
          throw new Error("Rebuild did not start: " + response.status);
        })
      ]);
      try {
        assert.equal((await admin.request(rebuildPath, "POST", input)).status, 409);
      } finally {
        resume();
      }
      const receipt = await running;
      assert.equal(receipt.status, 200);
      assert.equal(receipt.payload.data.result.status, "complete");
      assert.equal(receipt.payload.data.result.groups[0].local, "reloaded");
      assert.equal(services.cache.peek(namespace, "new"), true);
      assert.equal((await admin.request(rebuildPath, "POST", input)).status, 409);
      const trends = await reader.request("/api/admin/core/operations/redis/trends");
      assert.equal(trends.status, 200);
      assert.ok(Array.isArray(trends.payload.data.items));
      assert.equal((await admin.request("/api/bff/v1/admin/dashboard")).status, 200);
      const readerSnapshot = await reader.request("/api/bff/v1/admin/dashboard");
      assert.equal(readerSnapshot.status, 200);
      assert.deepEqual(Object.keys(readerSnapshot.payload.data.sections).sort(), ["cache", "redis"]);
      assert.equal((await reader.request("/api/admin/core/operations/capacity")).status, 403);
      assert.equal((await reader.request("/api/admin/core/operations/redis/detail", "POST", { key: "x" })).status, 403);
      const socket = await socketClient(base, adminToken, services.realtime);
      sockets.push(socket);
      const watched = await socket.request("admin-operations:watch", { enabled: true, generation: "first" });
      assert.equal(watched.generation, "first");
      assert.ok(watched.bootId);
      assert.equal((await socket.request("admin-operations:watch", { enabled: false })).watching, false);
      const untrusted = await httpClient(base, adminToken, { deviceProof: false });
      assert.equal((await untrusted.request("/api/bff/v1/admin/dashboard")).status, 403);

      // Independent section timeouts preserve other sections, and all viewers
      // share one source promise. No SSH or full DB scan is involved in this fixture.
      for (const [name, definition] of Object.entries(ops.definitions)) {
        definition.intervalMs = 5000;
        definition.read = async () => ({ fixture: name });
      }
      let reads = 0;
      ops.definitions.cache.read = async () => {
        reads++;
        return { latest: { l1HitRate: 50 } };
      };
      ops.definitions.health.read = async () => {
        throw new Error("offline");
      };
      await Promise.all([ops.sample(), ops.sample()]);
      assert.equal(reads, 1);
      const snapshot = ops.snapshot(users[0]);
      assert.equal(snapshot.sections.health.state, "unavailable");
      assert.equal(snapshot.sections.cache.state, "available");
      assert.equal(snapshot.kpis.cpu.value, null);
      const actualNow = Date.now,
        expired = actualNow() + 15001;
      try {
        Date.now = () => expired;
        assert.equal(
          ops.snapshot(users[0]).sections.cache.state,
          "stale",
          "three missed source intervals expire freshness"
        );
      } finally {
        Date.now = actualNow;
      }

      await socket.request("admin-operations:watch", { enabled: true, generation: "health-independent" });
      await socket.request("system:health-watch", false);
      await ops.sample();
      await until(() =>
        socket.events.some(
          ([event, value]) => event === "admin-operations:update" && value.generation === "health-independent"
        )
      );
      assert.equal(reads, 1, "another view's health unwatch must not stop Overview or duplicate collection");
      await socket.request("admin-operations:watch", { enabled: false });

      const key = remember("string");
      await client.set(key, "first", { PX: 60000 });
      const req = { user: users[0] };
      const loaded = await inspector.detail(req, { key });
      const plan = {
        key,
        action: "edit",
        value: "second",
        ttl: "preserve",
        expectedRevision: loaded.revision,
        expectedExpiry: loaded.expiresAt
      };
      await assert.rejects(inspector.preview(req, { ...plan, ttl: "1e3" }), { statusCode: 400 });
      await assert.rejects(inspector.preview(req, { ...plan, value: { invalid: true } }), { statusCode: 400 });
      const preview = await inspector.preview(req, plan);
      const outcomes = await Promise.allSettled([
        inspector.apply(req, preview.id, plan),
        inspector.apply(req, preview.id, plan)
      ]);
      assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
      assert.equal(await client.get(key), "second");
      assert.ok((await client.pTTL(key)) > 50000);
      const current = await inspector.detail(req, { key });
      const stale = { ...plan, expectedRevision: current.revision, expectedExpiry: current.expiresAt };
      const stalePreview = await inspector.preview(req, stale);
      await client.pExpire(key, 120000);
      await assert.rejects(inspector.apply(req, stalePreview.id, stale), { statusCode: 409 });
      assert.equal(await client.get(key), "second");
      await client.set(key, "concurrent");
      await assert.rejects(inspector.preview(req, plan), { statusCode: 409 });

      for (const [kind, command, value] of [
        ["hash", ["HSET", "field", "old"], { field: "field", value: "new" }],
        ["list", ["RPUSH", "old", "two"], { index: 0, value: "new" }],
        ["set", ["SADD", "old"], "new"],
        ["zset", ["ZADD", "1", "old"], { member: "new", score: 2 }]
      ]) {
        const key = remember(kind);
        await client.sendCommand([command[0], key, ...command.slice(1)]);
        await client.pExpire(key, 60000);
        const detail = await inspector.detail(req, { key });
        assert.equal(detail.type, kind);
        const input = {
          key,
          action: "edit",
          value,
          ttl: "preserve",
          expectedRevision: detail.revision,
          expectedExpiry: detail.expiresAt
        };
        const preview = await inspector.preview(req, input);
        await inspector.apply(req, preview.id, input);
        assert.ok((await client.pTTL(key)) > 50000);
      }
      const sensitive = remember("session:private");
      await client.set(sensitive, "do-not-emit");
      await assert.rejects(inspector.detail({ user: users[1] }, { key: sensitive }), { statusCode: 403 });
      const sensitiveView = await inspector.detail(req, { key: sensitive });
      await assert.rejects(
        inspector.preview(req, {
          key: sensitive,
          action: "delete",
          expectedRevision: sensitiveView.revision,
          expectedExpiry: sensitiveView.expiresAt
        }),
        { statusCode: 403 }
      );

      // Two independent Node processes contend on one atomic Redis revision.
      const raceKey = remember("process-race");
      await client.set(raceKey, "base");
      const revision = await inspector.command(["EVAL", inspector.LUA_REVISION, "1", raceKey]);
      const worker = value =>
        new Promise((resolve, reject) => {
          const script =
            "const x=require('./services/redisInspector');x.command(" +
            JSON.stringify([
              "EVAL",
              inspector.LUA_MUTATE,
              "1",
              raceKey,
              revision[0],
              revision[1],
              String(revision[3]),
              "edit",
              "preserve",
              JSON.stringify(value),
              "",
              ""
            ]) +
            ").then(r=>{process.stdout.write(JSON.stringify(r));x.stop()},e=>{process.stderr.write(e.message);x.stop();process.exitCode=1})";
          const child = spawn(process.execPath, ["-e", script], { cwd: process.cwd(), env: process.env });
          let out = "";
          child.stdout.on("data", chunk => (out += chunk));
          child.on("error", reject);
          child.on("close", code => (code ? reject(new Error("Redis worker failed")) : resolve(JSON.parse(out))));
        });
      const raced = await Promise.all([worker("one"), worker("two")]);
      assert.equal(raced.filter(row => Number(row[0]) === 1).length, 1);

      // SCAN pages are exact-size, owner bound and retain sparse/duplicate-safe traversal.
      for (let i = 0; i < 23; i++) await client.set(remember("scan:" + i), String(i));
      const found = [];
      let cursor;
      do {
        const page = await inspector.scan({ prefix: prefix + ":scan:", ...(cursor ? { cursor } : {}) }, "owner");
        assert.ok(page.items.length <= 10);
        found.push(...page.items.map(item => item.key));
        cursor = page.nextCursor;
        if (cursor)
          await assert.rejects(inspector.scan({ prefix: prefix + ":scan:", cursor }, "other"), { statusCode: 409 });
      } while (cursor);
      assert.equal(new Set(found).size, 23);
      assert.equal(found.length, 23);

      const future = Date.now() + 1000;
      await history.write(7, { cpu: 9 }, { at: future, identity: "fixture" });
      await history.write(7, { cpu: 1 }, { at: future - 100, identity: "fixture" });
      const page = await history.page({ stream: 7 });
      assert.equal(page.items[0].values.cpu, 9, "older writers cannot overwrite newer ring slots");
      assert.equal(page.budget.maxRecords, 9072);

      db.attach();
      await mongoose.connection.db
        .collection("ad_shape_fixture")
        .findOne({ email: "never-store-this@example.invalid" });
      const metrics = await db.snapshot({ force: true });
      const topology = await mongoose.connection.db.admin().command({ hello: 1 });
      assert.equal(metrics.replication.state, topology.setName ? "available" : "standalone");
      assert.equal(metrics.commandMonitoring, "available");
      assert.doesNotMatch(JSON.stringify(metrics), /never-store-this@example/);
      assert.ok(metrics.shapes.some(row => row.collection === "ad_shape_fixture"));
      const badMetadata = await admin.request("/api/admin/core/operations/browser/diagnostics", "POST", {
        optIn: true,
        purpose: "Inspect browser",
        ttlMinutes: 5,
        metadata: { token: "never-store" }
      });
      assert.equal(badMetadata.status, 400);
      const report = await admin.request("/api/admin/core/operations/browser/diagnostics", "POST", {
        optIn: true,
        purpose: "Inspect browser",
        ttlMinutes: 5,
        metadata: { schemaVersion: 1, localKeys: 3 }
      });
      assert.equal(report.status, 201);
      const list = await admin.request("/api/admin/core/operations/browser/diagnostics");
      assert.equal(list.payload.data.items.length, 1);
      assert.equal(
        (await admin.request("/api/admin/core/operations/browser/diagnostics/" + report.payload.data.id, "DELETE"))
          .status,
        200
      );
      const reports = await Promise.all(
        Array.from({ length: 24 }, () =>
          admin.request("/api/admin/core/operations/browser/diagnostics", "POST", {
            optIn: true,
            purpose: "Concurrent metadata fixture",
            ttlMinutes: 5,
            metadata: { schemaVersion: 1, localKeys: 3 }
          })
        )
      );
      assert.equal(reports.filter(result => result.status === 201).length, 20);
      assert.equal(reports.filter(result => result.status === 429).length, 4);
      assert.equal(
        await require("../../models/BrowserStorageDiagnostic").countDocuments({ owner: users[0]._id }),
        20,
        "unique owner slots enforce the metadata budget under concurrent requests"
      );
      const serverInfo = await inspector.server();
      assert.equal(serverInfo.state, "available");
      assert.ok(serverInfo.slowlog.items.every(item => !("arguments" in item) && !("client" in item)));

      await services.jobQueue.init();
      const cacheStats = services.cache.stats;
      const previewConnection = t.mock.method(services.cache, "stats", () => {
        const value = cacheStats();
        return { ...value, distributed: { ...value.distributed, configured: true, connected: true } };
      });
      const all = (await admin.request(previewPath, "POST", {})).payload.data;
      previewConnection.mock.restore();
      assert.equal(all.background, true);
      services.cache.set("fixture-new-group", "entry", true);
      const queuedInput = { planId: all.id, revision: all.revision, background: true };
      const submitted = await admin.request(rebuildPath, "POST", queuedInput);
      assert.equal(submitted.status, 202);
      const id = submitted.payload.data.job.id;
      const replay = await admin.request(rebuildPath, "POST", queuedInput);
      assert.equal(replay.payload.data.job.id, id);
      const receiptPath = rebuildPath + "/receipts/" + id;
      assert.equal((await reader.request(receiptPath)).status, 404);
      await until(async () => (await services.jobQueue.detail(id)).status === "completed");
      const completed = (await admin.request(receiptPath)).payload.data.result;
      assert.ok(completed.node);
      assert.ok(completed.groups.some(group => group.namespace === namespace && group.local === "reloaded"));
      assert.equal(
        completed.groups.some(group => group.namespace === "fixture-new-group"),
        false
      );
      assert.equal(services.cache.peek("fixture-new-group", "entry"), true);
      const mapped = await require("../../services/tasks/adapters/coreJob").get(id);
      assert.equal(mapped.nodeId, completed.node);
    } finally {
      await services.jobQueue.drain();
      for (const [name, value] of Object.entries(originalDefinitions)) Object.assign(ops.definitions[name], value);
      for (const socket of sockets) socket.ws.close();
      ops.stop();
      db.detach();
      inspector.stop();
      services.realtime.close();
      await services.cache.stop();
      await services.realtimeCluster.stop();
      if (keys.length) await client.del(keys);
      await client.quit();
      if (server) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);

test("worker presence keeps a busy row at the detail limit and retires a drained process", async () => {
  assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
  const dbName = "app_ci_worker_overview_" + crypto.randomBytes(6).toString("hex");
  const Worker = require("../../models/WorkerPresence");
  const overview = require("../../services/workerOverview");
  const environment = require("../../services/releaseIdentity").current().environment;
  const reader = { permissions: { admin: ["jobs.read"] } };
  const read = async () => overview.view(await overview.collect(), reader);
  await mongoose.connect(process.env.MONGO_URI, { dbName });
  try {
    const activity = [{ id: "fixture", name: "core.echo", attempt: 1 }];
    await overview.record("core", { health: "up", concurrency: 2, activity });
    const now = Date.now();
    const idle = { kind: "core", environment, health: "up", lastSeenAt: new Date(now) };
    await Worker.insertMany([
      ...Array.from({ length: 100 }, (_, i) => ({ ...idle, _id: "idle-" + i })),
      { ...idle, _id: "future", lastSeenAt: new Date(now + 600000) },
      { ...idle, _id: "old", lastSeenAt: new Date(now - 31000), activity },
      { ...idle, _id: "expired", lastSeenAt: new Date(now - 86400001) },
      { ...idle, _id: "fleet", kind: "fleet", activity }
    ]);
    const view = await read();
    assert.equal(view.total, 103);
    assert.equal(view.items.length, 100);
    assert.equal(view.counts.offline, 1);
    assert.equal(view.counts.unavailable, 1);
    assert.equal(view.counts.busy, 1);
    assert.equal(view.items[0].activity[0].id, "fixture");
    assert.ok(view.items.every(row => row.kind === "core"));
    await overview.record("core", { health: "stopped", concurrency: 2, activity }, true);
    assert.equal((await read()).counts.draining, 1);
    await overview.finish();
    const ended = await read();
    assert.equal(ended.counts.offline, 2);
    assert.equal(ended.counts.draining, 0);
    assert.equal(ended.counts.busy, 0);
    assert.deepEqual((await Worker.findById(view.items[0].id).lean()).activity, []);
  } finally {
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
