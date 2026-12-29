"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { createClient } = require("redis");
const { randomBytes } = require("node:crypto");
const manager = require("../../services/redisManager");
const inspector = require("../../services/redisInspector");
const cleanup = require("../../services/redisManager/cleanup");
const Preview = require("../../models/AdminOperationPreview");
const User = require("../../models/User");
const Rule = require("../../models/RedisCleanup");
const { httpClient } = require("../helpers/core-client");

test(
  "Redis Manager real ACL, TTL, conflict, restore, typed data, cursor, server aliases, cleanup and audit",
  { skip: !process.env.REDIS_URL, timeout: 90000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    assert.match(process.env.REDIS_URL, /^redis:\/\/127\.0\.0\.1:6379(?:\/\d+)?$/);
    const id = "rm" + randomBytes(6).toString("hex");
    const dbName = "app_ci_" + id;
    const previous = {
      REDIS_PREFIX: process.env.REDIS_PREFIX,
      REDIS_MANAGER_CONNECTIONS: process.env.REDIS_MANAGER_CONNECTIONS
    };
    process.env.REDIS_PREFIX = id;
    process.env.REDIS_MANAGER_CONNECTIONS = JSON.stringify({ mirror: process.env.REDIS_URL });
    const redis = createClient({ url: process.env.REDIS_URL });
    redis.on("error", () => {});
    const keys = new Set();
    const key = s => {
      const k = id + ":data:" + s;
      keys.add(k);
      return k;
    };
    let server;
    try {
      await redis.connect();
      await mongoose.connect(process.env.MONGO_URI, { dbName, autoCreate: false, autoIndex: false });
      await Preview.init();
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const admin = await User.create({
        role: "admin",
        active: true,
        name: "Redis integration",
        username: id,
        email: id + "@example.invalid",
        passwordHash: "unused"
      });
      const call = (op, body = {}, user = admin) => manager.dispatch({ user, body }, op);
      const apply = async input => call("apply", { id: (await call("preview", input)).id });
      const reader = { _id: new mongoose.Types.ObjectId(), role: "user", permissions: { admin: ["redis.read"] } };
      assert.deepEqual(manager.profiles({ user: reader }).connections, ["main"]);
      await assert.rejects(call("browse", { connection: "mirror" }, reader), { statusCode: 403 });
      const k = key("sample");
      await assert.rejects(call("detail", { key: k }, reader), { statusCode: 403 });
      for (const [type, value] of Object.entries({
        hash: [["foo", "bar"]],
        string: "ẩn-123",
        list: ["z", "a", "z"],
        set: ["a", "b"],
        zset: [["quang", 1.25]]
      })) {
        const name = key(type);
        await apply({ key: name, action: "create", type, value, ttl: { ms: 90000 } });
        const before = await call("detail", { key: name });
        if (type === "set") before.value.sort();
        assert.deepEqual(before.value, value);
        await apply({ key: name, action: "edit", stamp: before.stamp, type, value });
        assert.equal(await redis.sendCommand(["PEXPIRETIME", name]), before.expiry);
        await assert.rejects(apply({ key: name, action: "create", type, value }), { statusCode: 409 });
      }
      await redis.set(k, "initial");
      const state = await call("detail", { key: k });
      const plan = await call("preview", { key: k, action: "edit", type: "string", value: "new", stamp: state.stamp });
      await assert.rejects(call("apply", { id: plan.id, connection: "mirror" }), { statusCode: 409 });
      await assert.rejects(call("apply", { id: plan.id }, reader), { statusCode: 409 });
      await redis.pExpire(k, 100000);
      await assert.rejects(call("apply", { id: plan.id }), { statusCode: 409 });
      assert.equal(await redis.get(k), "initial");
      await assert.rejects(call("apply", { id: plan.id }), { statusCode: 409 });
      const { stamp } = await call("detail", { key: k });
      const { id: backupId } = await call("backup", { key: k, stamp });
      assert.doesNotMatch(JSON.stringify(await Preview.findById(backupId)), /initial/);
      await apply({ key: k, stamp, action: "edit", type: "string", value: "changed" });
      await apply({ action: "restore", backupId });
      assert.equal(await redis.get(k), "initial");
      const a = key("copy"),
        b = key("renamed");
      await apply({ action: "copy", key: k, to: a, stamp });
      await apply({ action: "rename", key: a, to: b, stamp: (await call("detail", { key: a })).stamp });
      assert.equal(await redis.get(b), "initial");
      await apply({ action: "ttl", keys: [k, b], ttl: "persist" });
      assert.equal(await redis.pTTL(b), -1);
      const exported = await call("export", { keys: [b] });
      await apply({ action: "delete", keys: [b] });
      await apply({ action: "import", ...exported });
      assert.equal(await redis.get(b), "initial");
      const batch = await call("preview", { action: "delete", keys: [b, k] });
      await redis.set(k, "concurrent");
      assert.deepEqual(
        (await call("apply", { id: batch.id })).results.map(x => x.outcome),
        ["applied", "conflict"]
      );
      assert.equal(await redis.get(k), "concurrent");
      await assert.rejects(call("preview", { action: "delete", keys: [key("token:abc")] }), { statusCode: 403 });
      assert.equal((await call("console", { line: "TYPE " + k })).result, "string");
      const expiring = key("field-expire");
      if ((await redis.sendCommand(["COMMAND", "INFO", "HPEXPIRETIME"]))[0]) {
        await redis.hSet(expiring, "field", "temporary");
        await redis.sendCommand(["HPEXPIRE", expiring, "60000", "FIELDS", "1", "field"]);
        await assert.rejects(call("detail", { key: expiring }), { statusCode: 413 });
      }
      const stream = key("events");
      await redis.sendCommand(["XADD", stream, "*", "sample", "1"]);
      await redis.sendCommand(["XGROUP", "CREATE", stream, "workers", "0"]);
      assert.equal((await call("detail", { key: stream, group: "workers" })).value.groups[0].name, "workers");
      const cacheKey = id + ":cache:users:NDI";
      keys.add(cacheKey);
      keys.add(id + ":cache-revision:key:users:NDI");
      await redis.set(cacheKey, JSON.stringify({ value: { name: "fixture", token: "do-not-read" } }));
      const cache = await call("detail", { key: cacheKey });
      assert.doesNotMatch(JSON.stringify(cache), /do-not-read/);
      await apply({ action: "invalidate", key: cacheKey, stamp: cache.stamp });
      assert.equal(await redis.exists(cacheKey), 0);
      assert.equal(await redis.get(id + ":cache-revision:key:users:NDI"), "1");
      const counter = id + ":ratelimit:dGVzdA:10";
      keys.add(counter);
      await redis.set(counter, "10");
      await apply({ action: "reset", key: counter, stamp: (await call("detail", { key: counter })).stamp });
      assert.equal(await redis.exists(counter), 0);
      const tmp = key("tmp:demo:one"),
        limited = key("tmp:demo:two");
      await redis.set(tmp, "temp");
      await redis.set(limited, "limited", { PX: 90000 });
      const settings = { enabled: true, time: "03:00", prefix: id + ":data:tmp:demo:" };
      await assert.rejects(call("scheduleSave", { ...settings, prefix: id + ":" }));
      await assert.rejects(call("scheduleSave", settings));
      const preview = await call("schedulePreview", settings);
      assert.deepEqual(preview.keys, [tmp]);
      await assert.rejects(call("scheduleSave", { ...settings, time: "04:00", previewId: preview.id }), {
        statusCode: 409
      });
      const previewId = (await call("schedulePreview", settings)).id;
      await call("scheduleSave", { ...settings, previewId });
      await assert.rejects(call("scheduleSave", { ...settings, previewId }), { statusCode: 409 });
      await Rule.updateOne({}, { $set: { next: new Date(0) } });
      await Promise.all([cleanup.tick(), cleanup.tick()]);
      assert.equal(await redis.exists(tmp), 0);
      assert.equal(await redis.exists(limited), 1);
      await call("scheduleSave", { enabled: false });
      assert.equal((await call("status")).sample.state, "available");
      assert.doesNotMatch(JSON.stringify(await call("journal")), /concurrent|initial|do-not-read/);
      const app = require("../../app"),
        services = require("../../services");
      server = app().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      const token = (await services.auth.createSession(admin, { get: () => "Redis test", ip: "127.0.0.1" })).token;
      const client = await httpClient(base, token);
      const api = "/api/admin/core/operations/redis-manager";
      assert.equal((await client.request(api)).status, 200);
      const legacy = api.replace("-manager", "");
      const hidden = key("accessToken:private-id");
      await redis.set(hidden, "never");
      assert.equal((await client.request(legacy + "/detail", "POST", { key: hidden })).status, 403);
      assert.equal((await client.request(legacy + "/preview", "POST", { key: cacheKey })).status, 403);
      const legacyScan = await client.request(legacy + "/keys?prefix=" + encodeURIComponent(hidden));
      assert.equal(legacyScan.status, 200);
      assert.doesNotMatch(JSON.stringify(legacyScan.payload.data), /private-id/);
      const browse = await client.request(api + "/browse", "POST", { prefix: id + ":" });
      assert.equal(browse.status, 200);
      assert.ok(browse.payload.data.items.some(i => i.key === k));
      assert.equal((await client.request(api + "/console", "POST", { line: "FLUSHALL" })).status, 400);
    } finally {
      inspector.stop();
      if (redis.isReady && keys.size) await redis.del([...keys]);
      if (redis.isOpen) redis.destroy();
      if (server) await new Promise(r => server.close(r));
      if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      for (const [k, v] of Object.entries(previous))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  }
);
