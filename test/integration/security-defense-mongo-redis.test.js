"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const crypto = require("node:crypto");
const { fork } = require("node:child_process");
const { createClient } = require("redis");
const mongoose = require("mongoose");
const uri = process.env.SECURITY_DEFENSE_TEST_MONGO_URI;
const redisUrl = process.env.SECURITY_DEFENSE_TEST_REDIS_URL;
if (uri && !/^mongodb:\/\/127\.0\.0\.1:\d+\/security_defense_test$/.test(uri))
  throw Error("dedicated_defense_database_required");
if (redisUrl && !/^redis:\/\/127\.0\.0\.1:\d+(?:\/\d+)?$/.test(redisUrl))
  throw Error("disposable_loopback_redis_required");
const Q = require("../../models/SecurityQuarantine");
const Config = require("../../models/Config");
const Lock = require("../../models/OperationLock");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(work, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await work()) return;
    await delay(50);
  }
  throw Error("defense_condition_timeout");
}
test(
  "two real processes converge through Redis/reconnect, fence concurrent release and recover owned Cloudflare intents",
  { skip: !uri || !redisUrl, timeout: 120000 },
  async () => {
    const children = [],
      rules = new Map(),
      zone = "f".repeat(32);
    const ip = "203.0.113.41",
      prefix = "defense_test_" + crypto.randomUUID();
    let redis,
      provider,
      sequence = 0,
      creates = 0,
      level = "medium",
      rejectCreateOnce = false,
      failDelete = false;
    let holdDelete = false,
      deleteArrived = false,
      heldResponse;
    const deletedZones = [];
    try {
      await mongoose.connect(uri);
      await mongoose.connection.dropDatabase();
      redis = createClient({ url: redisUrl });
      redis.on("error", () => {});
      await redis.connect();
      await Promise.all([Q.init(), Config.init(), Lock.init()]);
      await Config.insertMany(
        Object.entries({
          security_defense_enabled: true,
          security_defense_auto_local: false,
          security_cloudflare_enabled: true,
          security_cloudflare_zone_id: zone,
          security_cloudflare_api_token: "synthetic-provider-token"
        }).map(([key, value]) => ({ key, value, type: typeof value }))
      );
      provider = http
        .createServer(async (req, res) => {
          let raw = "";
          for await (const chunk of req) raw += chunk;
          const body = raw ? JSON.parse(raw) : {};
          const url = new URL(req.url, "http://fixture");
          const respond = (status, result) => {
            res.writeHead(status, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: status < 400, result }));
          };
          if (url.pathname.endsWith("/settings/security_level")) {
            if (req.method === "PATCH") level = body.value;
            return respond(200, { value: level, editable: true });
          }
          if (req.method === "POST") {
            creates++;
            const rule = { id: "rule-" + ++sequence, ...body };
            rules.set(rule.id, rule);
            if (rejectCreateOnce) {
              rejectCreateOnce = false;
              return respond(503, null);
            }
            return respond(200, rule);
          }
          if (req.method === "DELETE") {
            deletedZones.push(url.pathname.split("/")[4]);
            const id = url.pathname.split("/").at(-1);
            if (holdDelete) {
              deleteArrived = true;
              heldResponse = () => {
                rules.delete(id);
                respond(200, { id });
              };
              return;
            }
            if (failDelete) return respond(503, null);
            const existed = rules.delete(id);
            return respond(existed ? 200 : 404, { id });
          }
          return respond(
            200,
            [...rules.values()].filter(r => r.configuration.value === url.searchParams.get("configuration.value"))
          );
        })
        .listen(0, "127.0.0.1");
      await new Promise(resolve => provider.once("listening", resolve));
      const fixtureUrl = "http://127.0.0.1:" + provider.address().port;
      async function start() {
        const child = fork(path.join(__dirname, "../helpers/security-defense-process.js"), [], {
          env: {
            ...process.env,
            NODE_ENV: "test",
            SECURITY_DEFENSE_TEST_MONGO_URI: uri,
            REDIS_URL: redisUrl,
            REDIS_PREFIX: prefix,
            DEFENSE_PROVIDER_FIXTURE: fixtureUrl
          },
          stdio: ["ignore", "pipe", "pipe", "ipc"]
        });
        const pending = new Map();
        let id = 0,
          logs = "";
        child.stdout.on("data", chunk => {
          logs = (logs + chunk).slice(-2000);
        });
        child.stderr.on("data", chunk => {
          logs = (logs + chunk).slice(-2000);
        });
        children.push(child);
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error("child_ready_timeout " + logs)), 15000);
          child.on("message", message => {
            if (message.ready) {
              clearTimeout(timer);
              resolve();
            }
            if (message.fatal) {
              clearTimeout(timer);
              reject(Error(message.fatal));
            }
            const work = pending.get(message.id);
            if (work) {
              pending.delete(message.id);
              message.error
                ? work.reject(Object.assign(Error(message.error.key || message.error.message), message.error))
                : work.resolve(message.result);
            }
          });
          child.once("exit", code => {
            clearTimeout(timer);
            for (const work of pending.values()) work.reject(Error("child_exit_" + code + " " + logs));
            pending.clear();
            if (code) reject(Error("child_exit_" + code + " " + logs));
          });
        });
        return {
          child,
          call(method, ...args) {
            return new Promise((resolve, reject) => {
              const requestId = ++id;
              pending.set(requestId, { resolve, reject });
              child.send({ id: requestId, method, args });
            });
          }
        };
      }
      const a = await start(),
        b = await start();
      await a.call("quarantine", ip, { mode: "local", source: "manual" });
      await until(async () => (await b.call("request", ip)).status === 403);
      await b.call("release", ip);
      await until(async () => (await a.call("request", ip)).allowed);
      await b.call("cacheStop");
      await a.call("quarantine", ip, { mode: "local" });
      await until(async () => (await b.call("request", ip)).status === 403, 7500);
      await a.call("release", ip);
      await b.call("cacheStart");
      await until(async () => (await b.call("request", ip)).allowed, 7500);
      await a.call("quarantine", ip, { mode: "local" });
      await until(async () => (await b.call("request", ip)).status === 403);
      await b.call("pausePeriodic");
      await Q.deleteOne({ ip });
      await redis.sendCommand(["CLIENT", "KILL", "TYPE", "pubsub"]);
      await until(async () => (await b.call("request", ip)).allowed);
      await b.call("resumePeriodic");
      console.log("PASS two-process Redis invalidation, disconnected server reconciliation and reconnect");

      await a.call("quarantine", ip, { mode: "block", source: "manual" });
      const old = await Q.findOne({ ip }).lean();
      holdDelete = true;
      const release = a.call("release", ip);
      await until(() => deleteArrived);
      await assert.rejects(b.call("quarantine", ip, { mode: "block" }), error => error.statusCode === 409);
      // Fault-inject a legacy writer bypassing the lease: revision CAS must still protect its renewal.
      rules.set("newer-rule", { id: "newer-rule", configuration: { value: ip }, notes: "fixture legacy renewal" });
      await Q.updateOne({ _id: old._id }, { $set: { revision: old.revision + 1, cloudflareRuleId: "newer-rule" } });
      holdDelete = false;
      heldResponse();
      heldResponse = null;
      await assert.rejects(release, error => error.statusCode === 409);
      assert.equal((await Q.findOne({ ip }).lean()).cloudflareRuleId, "newer-rule");
      assert.ok(rules.has("newer-rule"));
      await b.call("release", ip);
      assert.equal(rules.size, 0);
      console.log("PASS per-IP distributed lease and stale-release revision fencing");

      rejectCreateOnce = true;
      const createsBefore = creates;
      const pending = await a.call("quarantine", ip, { mode: "block", source: "manual" });
      assert.equal(pending.edgePending, true);
      assert.equal(pending.mode, "local");
      assert.equal(rules.size, 1);
      assert.equal(creates, createsBefore + 1);
      const saved = await Q.findOne({ ip }).lean();
      assert.ok(saved.edgeOperationId);
      assert.equal(saved.cloudflareZoneId, zone);
      await assert.rejects(a.call("cfUpdate", { enabled: false }), error => error.statusCode === 409);
      await assert.rejects(a.call("cfUpdate", { zoneId: "a".repeat(32) }), error => error.statusCode === 409);
      await assert.rejects(a.call("cfUpdate", { clearToken: true }), error => error.statusCode === 409);
      await Q.updateOne({ ip }, { $set: { edgeRetryAt: new Date(0) } });
      await until(async () => (await Q.findOne({ ip }).lean())?.edgePending === false, 10000);
      assert.equal(creates, createsBefore + 1, "recover unknown POST by ownership note without creating again");
      assert.equal(rules.size, 1);
      failDelete = true;
      await assert.rejects(b.call("release", ip));
      assert.ok(await Q.exists({ ip }));
      assert.equal(rules.size, 1);
      failDelete = false;
      // Simulate an out-of-band config change; cleanup must retain the original zone.
      await Config.updateOne({ key: "security_cloudflare_zone_id" }, { $set: { value: "a".repeat(32) } });
      await b.call("release", ip);
      assert.equal(deletedZones.at(-1), zone);
      assert.equal(rules.size, 0);
      assert.equal(await Q.countDocuments({}), 0);
      console.log(
        "PASS durable unknown-edge intent, retry adoption, cleanup failure retention and pinned-zone cleanup"
      );

      const enabled = await a.call("underAttack", true);
      assert.equal(enabled.managed, true);
      await a.call("noteThreat");
      await assert.rejects(
        b.call("underAttack", false, { automatic: true, recoveryMinutes: 1 }),
        error => error.statusCode === 409
      );
      assert.equal(level, "under_attack", "quiet node cannot recover while another node reports a threat");
      level = "low";
      const disabled = await b.call("underAttack", false);
      assert.equal(disabled.securityLevel, "low");
      assert.equal(level, "low");
      assert.equal((await a.call("snapshot")).cloudflare.hasToken, true);
      assert.equal(JSON.stringify(await a.call("snapshot")).includes("synthetic-provider-token"), false);
      console.log(
        "PASS real provider transport read-back, cross-process ownership and safe external-change preservation"
      );
    } finally {
      holdDelete = false;
      heldResponse?.();
      for (const child of children) {
        if (child.exitCode === null) {
          child.send({ id: -1, method: "stop", args: [] });
        }
      }
      await delay(200);
      for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
      if (provider) {
        provider.closeAllConnections();
        await new Promise(resolve => provider.close(resolve));
      }
      if (redis?.isOpen) {
        const keys = [];
        for await (const batch of redis.scanIterator({ MATCH: prefix + ":*", COUNT: 100 })) keys.push(...batch);
        if (keys.length) await redis.del(keys);
        await redis.quit();
      }
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
