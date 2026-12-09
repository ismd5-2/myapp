const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const { fork } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const { createClient } = require("redis");
const Snapshot = require("../../models/UrlBlocklistSnapshot");
const AuditLog = require("../../models/AuditLog");
const Delivery = require("../../models/UrlBlocklistDelivery");
const SecurityQuarantine = require("../../models/SecurityQuarantine");
const RateLimitHit = require("../../models/RateLimitHit");

const mongoUrl = process.env.URL_BLOCKLIST_TEST_MONGO;
const redisUrl = process.env.URL_BLOCKLIST_TEST_REDIS;
if (mongoUrl) assert.match(mongoUrl, /^mongodb:\/\/127\.0\.0\.1:\d+\/url_blocklist_test$/);
if (redisUrl) assert.match(redisUrl, /^redis:\/\/127\.0\.0\.1:\d+$/);
const hostname = "blocklist.example.test";
const workerTimeout = 30000;
const probe = (port, path, method = "GET", headers = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path, method, headers: { host: hostname, ...headers } },
      res => {
        res.resume();
        res.once("end", () => resolve(res.statusCode));
      }
    );
    req.on("error", reject);
    req.end();
  });

async function converge(node, revision, limit = 10000) {
  const start = Date.now();
  do {
    if ((await node.call("status")).verified === revision) return Date.now() - start;
    await delay(75);
  } while (Date.now() - start < limit);
  assert.fail("node did not verify revision " + revision);
}

async function mongoLink(uri) {
  const address = new URL(uri);
  const upstreamPort = Number(address.port);
  let online = true;
  const sockets = new Set();
  const proxy = net.createServer(socket => {
    if (!online) return void socket.destroy();
    const upstream = net.connect({ host: "127.0.0.1", port: upstreamPort });
    sockets.add(socket);
    for (const peer of [socket, upstream]) {
      peer.on("error", () => {});
    }
    socket.once("close", () => {
      sockets.delete(socket);
      upstream.destroy();
    });
    upstream.once("close", () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
  address.port = String(proxy.address().port);
  return {
    uri: address.toString(),
    offline() {
      online = false;
      for (const socket of sockets) socket.destroy();
    },
    online() {
      online = true;
    },
    close() {
      this.offline();
      return new Promise(resolve => proxy.close(resolve));
    }
  };
}

test(
  "two web processes preserve the last policy, recover missed updates, and keep blocked requests out of DB and traces",
  { skip: !mongoUrl || !redisUrl, timeout: 240000 },
  async t => {
    const prefix = "url_blocklist_" + randomUUID();
    const children = [];
    const spans = [];
    const collector = http.createServer(async (req, res) => {
      const parts = [];
      for await (const part of req) parts.push(part);
      spans.push(Buffer.concat(parts));
      res.writeHead(200).end();
    });
    await new Promise(resolve => collector.listen(0, "127.0.0.1", resolve));
    const redis = createClient({ url: redisUrl });
    const monitor = redis.duplicate();
    redis.on("error", () => {});
    monitor.on("error", () => {});
    t.after(async () => {
      await Promise.all(children.map(child => child.call("close").catch(() => child.process.kill())));
      if (monitor.isOpen) monitor.destroy();
      if (redis.isOpen) redis.destroy();
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await new Promise(resolve => collector.close(resolve));
    });
    await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 5000 });
    await mongoose.connection.dropDatabase();
    await redis.connect();
    async function worker(traced = false, database = mongoUrl) {
      const process = fork(require.resolve("../helpers/url-blocklist-process"), {
        env: {
          ...global.process.env,
          APP_URL: "https://" + hostname,
          TRUST_PROXY: "127.0.0.1/32",
          URL_BLOCKLIST_TEST_MONGO: database,
          REDIS_URL: redisUrl,
          REDIS_PREFIX: prefix,
          CACHE_DRIVER: "redis",
          REALTIME_DRIVER: "memory",
          TRACING_ENABLED: traced ? "true" : "false",
          OTEL_BSP_SCHEDULE_DELAY: "100",
          OTEL_TRACES_SAMPLER: "always_on",
          OTEL_METRICS_EXPORTER: "none",
          OTEL_LOGS_EXPORTER: "none",
          OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://127.0.0.1:" + collector.address().port + "/v1/traces"
        },
        execArgv: ["--require", require.resolve("../../instrumentation")]
      });
      let next = 0;
      const send = new Map();
      const node = {
        process,
        call(name, ...args) {
          return new Promise((resolve, reject) => {
            const id = ++next;
            const timer = setTimeout(() => {
              send.delete(id);
              reject(new Error("worker did not reply to " + name));
            }, workerTimeout);
            send.set(id, { resolve, reject, name, timer });
            process.send({ id, name, args }, error => {
              if (error) {
                clearTimeout(timer);
                send.delete(id);
                reject(error);
              }
            });
          });
        }
      };
      children.push(node);
      process.on("message", msg => {
        const reply = send.get(msg.id);
        if (reply) {
          clearTimeout(reply.timer);
          send.delete(msg.id);
          if (msg.error) reply.reject(new Error(msg.error, { cause: reply.name }));
          else reply.resolve(msg.result);
        }
      });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          process.kill();
          reject(new Error("worker did not start"));
        }, workerTimeout);
        process.once("message", msg => {
          clearTimeout(timer);
          node.port = msg.port;
          if (!node.port) reject(new Error(msg.error || "worker missing port"));
          else resolve();
        });
        process.once("exit", code => {
          clearTimeout(timer);
          const error = new Error("worker exited with " + code);
          for (const reply of send.values()) {
            clearTimeout(reply.timer);
            reply.reject(error);
          }
          send.clear();
          reject(error);
        });
      });
      return node;
    }
    const a = await worker();
    const b = await worker(true);
    const first = await a.call("dashboard");
    assert.equal(first.revision, 0);
    assert.equal(first.items[0].enabled, false);
    const draft = first.items[0];
    const enabled = { ...draft, enabled: true };
    assert.equal((await a.call("publish", "edit", { revision: 0, rule: enabled }, draft.id)).revision, 1);
    const propagation = await converge(b, 1);
    t.diagnostic("Redis healthy convergence " + propagation + " ms");
    await assert.rejects(b.call("publish", "edit", { revision: 0, rule: draft }, draft.id), /conflict/);
    await assert.rejects(b.call("publish", "create", { revision: 1, rule: enabled }), /overlap/);
    await assert.rejects(
      b.call("publish", "create", { revision: 1, rule: { ...enabled, path: "/api/system/ready" } }),
      /protected/
    );
    await t.test("keeps the installed matcher during MongoDB loss and requires MongoDB at cold start", async () => {
      const link = await mongoLink(mongoUrl);
      let live;
      try {
        live = await worker(false, link.uri);
        assert.equal((await live.call("status")).verified, 1);
        link.offline();
        const failed = live.call("reconcile");
        const expectedFailure = assert.rejects(failed);
        assert.equal(await probe(live.port, draft.path), 403);
        await expectedFailure;
        const during = await live.call("status");
        assert.equal(during.verified, 1);
        assert.equal(during.lastError, "sync_failed");
        await assert.rejects(worker(false, link.uri), /ECONNRESET|server selection|closed|ECONNREFUSED|worker exited/i);
        link.online();
        await live.call("reconcile");
        assert.equal((await live.call("status")).lastError, "");
        assert.equal(await probe(live.port, draft.path), 403);
      } finally {
        await live?.call("close");
        await link.close();
      }
    });
    await t.test("coalesces concurrent MongoDB reconciliation and avoids healthy idle snapshot polling", async () => {
      await a.call("reconcile");
      const starting = await b.call("snapshotReads");
      await Promise.all(Array.from({ length: 12 }, () => b.call("reconcile")));
      const reads = (await b.call("snapshotReads")) - starting;
      assert.equal(reads, 1);
      const beforeIdle = await Promise.all([a, b].map(node => node.call("snapshotReads")));
      await delay(10500);
      const afterIdle = await Promise.all([a, b].map(node => node.call("snapshotReads")));
      assert.deepEqual(afterIdle, beforeIdle);
      t.diagnostic("12 reconciliations used " + reads + " MongoDB snapshot query; two idle ticks used zero");
    });
    await b.call("pause");
    await monitor.connect();
    const redisCommands = [];
    await monitor.monitor(command => redisCommands.push(command));
    const before = await b.call("commands");
    for (let index = 0; index < 10; index++) assert.equal(await probe(b.port, "/xmlrpc.php?sensitive=fixture"), 403);
    assert.equal(await b.call("commands"), before);
    assert.equal(
      redisCommands.some(command => command.includes(prefix)),
      false
    );
    monitor.destroy();
    assert.equal(await probe(b.port, "/api/system/health"), 200);
    await t.test("excludes blocked requests from trace export", async () => {
      const deadline = Date.now() + 5000;
      while (!spans.some(span => span.includes("/api/system/health")) && Date.now() < deadline) await delay(50);
      assert.ok(
        spans.some(span => span.includes("/api/system/health")),
        "trace collector received a control request"
      );
      assert.equal(
        spans.some(span => span.includes("/xmlrpc.php")),
        false,
        "blocked URL never reached trace export"
      );
    });
    await b.call("disconnectCache");
    assert.equal(await probe(b.port, draft.path), 403);
    assert.equal((await a.call("publish", "edit", { revision: 1, rule: draft }, draft.id)).revision, 2);
    assert.equal(await probe(b.port, draft.path), 403, "last verified version survives loss of Pub/Sub");
    await b.call("resume");
    await converge(b, 2);
    assert.notEqual(await probe(b.port, draft.path), 403);
    await b.call("reconnectCache");
    const keys = [];
    for await (const batch of redis.scanIterator({ MATCH: prefix + "*", COUNT: 100 })) keys.push(...batch);
    if (keys.length) await redis.del(keys);
    assert.equal((await a.call("publish", "restore", { revision: 2, restore: 1 })).revision, 3);
    await converge(b, 3);
    assert.equal(await probe(b.port, draft.path), 403);
    assert.equal(await Snapshot.countDocuments(), 3);
    const audit = await AuditLog.find({ resource: "url-blocklist" }).lean();
    assert.equal(audit.filter(row => row.metadata?.outcome === "succeeded").length, 3);
    const admission = audit.find(row => row.action === "security.url_blocklist_restore" && row.metadata.revision === 3);
    assert.ok(admission);
    assert.ok(
      audit.some(
        row =>
          row.action === "security.url_blocklist_restore.result" && row.metadata.admissionId === String(admission._id)
      )
    );
    const options = {
      host: hostname,
      nginx: [],
      cloudflare: false,
      paused: false,
      catalog: [],
      sensitiveEnabled: true,
      layers: ["system"]
    };
    assert.equal((await a.call("configure", { ...options, revision: 3 })).revision, 4);
    await converge(b, 4);
    await Promise.all([a, b].map(node => probe(node.port, "/.env?ignored=1")));
    await converge(a, 5, 15000);
    await converge(b, 5);
    const created = (await a.call("dashboard")).items.filter(rule => rule.path === "/.env");
    assert.equal(created.length, 1);
    assert.equal(created[0].source, "automatic");
    assert.deepEqual(created[0].layers, ["system"]);
    assert.equal(await probe(a.port, "/.env"), 403);
    await t.test(
      "counts sensitive probes across both nodes and quarantines on attempt 11 for 300 minutes",
      async () => {
        const ip = "203.0.113.52";
        const headers = { "X-Forwarded-For": ip };
        const knownPath = "/.env";
        // A protected route still counts as a probe and leaves the automation revision unchanged.
        const alternatePath = "/admin/.env";
        assert.equal(await probe(a.port, alternatePath, "GET", headers), 404);
        for (let i = 0; i < 9; i++) assert.equal(await probe(i % 2 ? a.port : b.port, knownPath, "GET", headers), 403);
        assert.equal(await SecurityQuarantine.exists({ ip }), null);
        assert.equal(await RateLimitHit.exists({ _id: "security:sensitive-path:" + ip }), null);
        const before = Date.now();
        assert.equal(await probe(a.port, alternatePath, "GET", headers), 403);
        const deadline = Date.now() + 8000;
        let item;
        while (!(item = await SecurityQuarantine.findOne({ ip }).lean())) {
          assert.ok(Date.now() < deadline, "quarantine was persisted by the background operation");
          await delay(50);
        }
        assert.equal(item.reason, "security_defense.sensitive_path_quarantine");
        assert.equal(item.mode, "local");
        assert.ok(Math.abs(item.expiresAt.getTime() - before - 300 * 60_000) < 5000);
        assert.equal(await probe(a.port, "/sw.js", "GET", headers), 403);
        assert.equal(await probe(a.port, "/api/system/health", "GET", headers), 403);
        assert.equal(await probe(a.port, "/api/system/health"), 200);
        while ((await probe(b.port, "/sw.js", "GET", headers)) !== 403) {
          assert.ok(Date.now() < deadline, "the second node picked up the quarantine");
          await delay(100);
        }
      }
    );
    await t.test("honors allowlist, concurrent shared claims and fallback during Redis disconnection", async () => {
      const headersFor = ip => ({ "X-Forwarded-For": ip });
      const path = "/admin/.env";
      const allowedIp = "203.0.113.53";
      const sharedIp = "203.0.113.54";
      const offlineIp = "203.0.113.55";
      await Promise.all([a, b].map(node => node.call("allowlist", [allowedIp])));
      for (const status of await Promise.all(
        Array.from({ length: 12 }, (_, index) => probe(index % 2 ? a.port : b.port, path, "GET", headersFor(allowedIp)))
      ))
        assert.equal(status, 404);
      await Promise.all([a, b].map(node => node.call("allowlist", [])));
      assert.equal(await SecurityQuarantine.exists({ ip: allowedIp }), null);

      async function waitForQuarantine(ip) {
        const deadline = Date.now() + 6000;
        while (!(await SecurityQuarantine.exists({ ip }))) {
          assert.ok(Date.now() < deadline, "quarantine was persisted");
          await delay(50);
        }
        assert.equal(await SecurityQuarantine.countDocuments({ ip }), 1);
        assert.equal(await RateLimitHit.exists({ _id: "security:sensitive-path:" + ip }), null);
      }
      const statuses = await Promise.all(
        Array.from({ length: 11 }, (_, index) => probe(index % 2 ? a.port : b.port, path, "GET", headersFor(sharedIp)))
      );
      assert.equal(statuses.filter(status => status === 403).length, 1);
      assert.equal(statuses.filter(status => status === 404).length, 10);
      await waitForQuarantine(sharedIp);

      await a.call("disconnectCache");
      try {
        for (let index = 0; index < 10; index++)
          assert.equal(await probe(a.port, path, "GET", headersFor(offlineIp)), 404);
        assert.equal(await probe(a.port, path, "GET", headersFor(offlineIp)), 403);
        assert.equal((await a.call("counter")).source, "local");
        await waitForQuarantine(offlineIp);
      } finally {
        await a.call("reconnectCache");
      }
      await delay(1050);
      assert.equal(await probe(a.port, path, "GET", headersFor("203.0.113.56")), 404);
      assert.equal((await a.call("counter")).source, "redis");
    });
    await t.test("shared counter survives web restart and Redis expires its idle windows", async () => {
      const ip = "203.0.113.57";
      const headers = { "X-Forwarded-For": ip };
      const path = "/admin/.env";
      const redisPrefix = prefix + ":shared:{" + prefix + ":security-sensitive-path}:";
      const key = createHash("sha256").update(ip).digest("base64url");
      async function warmCounter(node) {
        const deadline = Date.now() + 8000;
        do {
          assert.equal(await probe(node.port, path, "GET", { "X-Forwarded-For": "203.0.113.58" }), 404);
          if ((await node.call("counter")).source === "redis") return;
          await delay(1050);
        } while (Date.now() < deadline);
        assert.fail("worker did not establish Redis counter readiness");
      }
      const initial = await worker();
      await warmCounter(initial);
      for (let index = 0; index < 5; index++) assert.equal(await probe(initial.port, path, "GET", headers), 404);
      assert.equal(await redis.hGet(redisPrefix + "counts", key), "5:0");
      await initial.call("close");
      const restarted = await worker();
      await warmCounter(restarted);
      assert.equal(await redis.hGet(redisPrefix + "counts", key), "5:0");
      for (let index = 0; index < 5; index++) assert.equal(await probe(restarted.port, path, "GET", headers), 404);
      assert.equal(await redis.hGet(redisPrefix + "counts", key), "10:0");
      assert.equal(await probe(restarted.port, path, "GET", headers), 403);
      const ttl = await redis.pTTL(redisPrefix + "expires");
      assert.ok(ttl > 590000 && ttl <= 600000);
      await Promise.all([redis.pExpire(redisPrefix + "expires", 1), redis.pExpire(redisPrefix + "counts", 1)]);
      await delay(30);
      assert.equal(await redis.exists(redisPrefix + "expires"), 0);
      assert.equal(await redis.exists(redisPrefix + "counts"), 0);
      await restarted.call("close");
    });
    await a.call("publish", "remove", { revision: 5 }, created[0].id);
    await converge(b, 6);
    assert.equal(await probe(b.port, "/.env"), 404);
    assert.equal((await a.call("configure", { ...options, revision: 6, sensitiveEnabled: false })).revision, 7);
    await converge(b, 7);
    assert.equal(
      (await a.call("dashboard")).items.some(rule => rule.path === "/.env"),
      false
    );
    assert.deepEqual((await a.call("dashboard")).exclusions, [{ host: hostname, path: "/.env", method: "*" }]);
    await a.call("enableFixtures");
    const binding = { ...options, revision: 7, sensitiveEnabled: false, nginx: ["primary"], cloudflare: true };
    assert.equal((await a.call("configure", binding)).revision, 8);
    const multi = { ...enabled, path: "/automatic-edge", layers: ["system", "nginx", "cloudflare"] };
    const added = await a.call("publish", "create", { revision: 8, rule: multi });
    assert.equal(added.revision, 9);
    async function verifyDelivery(revision, paths) {
      const deadline = Date.now() + 15000;
      do {
        const rows = await Delivery.find({ site: hostname }).lean();
        if (rows.length === 2 && rows.every(row => row.verified === revision)) {
          assert.deepEqual(
            rows.map(row => row.observed.paths),
            [paths, paths]
          );
          return;
        }
        await delay(100);
      } while (Date.now() < deadline);
      assert.fail("edge targets did not converge to " + revision);
    }
    await verifyDelivery(9, [multi.path]);
    const row = (await a.call("dashboard")).items.find(rule => rule.path === multi.path);
    const renamed = { ...multi, path: "/automatic-edge-renamed" };
    await a.call("publish", "edit", { revision: 9, rule: renamed }, row.id);
    await verifyDelivery(10, [renamed.path]);
    await a.call("publish", "remove", { revision: 10 }, row.id);
    await verifyDelivery(11, []);
    // A detected probe with an empty optional catalog must publish to every selected layer.
    await a.call("configure", { ...binding, revision: 11, sensitiveEnabled: true, layers: multi.layers });
    await converge(b, 12);
    await Promise.all([a, b].map(node => probe(node.port, "/.git/config?ignored=1")));
    await converge(a, 13, 15000);
    await converge(b, 13);
    const autoEdge = (await a.call("dashboard")).items.filter(rule => rule.path === "/.git/config");
    assert.equal(autoEdge.length, 1);
    assert.equal(autoEdge[0].source, "automatic");
    assert.deepEqual(autoEdge[0].layers, multi.layers);
    await verifyDelivery(13, ["/.git/config"]);
    assert.equal(await probe(b.port, "/.git/config"), 403);
    await t.test("measures healthy commit-to-Fleet propagation across 20 revisions", async subtest => {
      const timings = [];
      for (let index = 0; index < 20; index++) {
        const before = Date.now();
        const saved = await a.call("publish", "create", {
          revision: 13 + index,
          rule: { ...draft, path: "/convergence-fixture-" + index, enabled: false }
        });
        await converge(b, saved.revision);
        timings.push(Date.now() - before);
      }
      timings.sort((left, right) => left - right);
      const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
      subtest.diagnostic("commit and Redis propagation p95 " + p95 + " ms, n=" + timings.length);
      assert.ok(p95 <= 2000, "observed p95 must meet the two-second healthy propagation target");
    });
    await t.test("requires Fleet support and approval before committing detected paths", async () => {
      const approve = "/review-approve";
      const reject = "/review-reject";
      const revoked = "/review-revoked";
      const initial = (await a.call("status")).verified;
      await a.call("heartbeat", "fixture-a");
      await b.call("heartbeat", "fixture-b", 2);
      const input = {
        ...binding,
        sensitiveEnabled: true,
        layers: ["system"],
        revision: initial,
        reviewRequired: true,
        catalog: [approve, reject, revoked]
      };
      await assert.rejects(a.call("configure", input), /v2_fleet_required/);
      await b.call("heartbeat", "fixture-b");
      const { revision } = await a.call("configure", input);
      await converge(b, revision);
      await a.call("heartbeat", "fixture-a");
      await b.call("heartbeat", "fixture-b");
      for (const path of [approve, reject, revoked]) assert.equal(await probe(a.port, path), 404);

      let reviews;
      const deadline = Date.now() + 20000;
      do {
        reviews = await a.call("reviews");
        if (reviews.items.length === 3) break;
        await delay(200);
      } while (Date.now() < deadline);
      assert.equal(reviews.revision, revision);
      assert.equal(reviews.items.length, 3);
      const pending = new Map(reviews.items.map(item => [item.path, item.id]));
      assert.equal(await probe(b.port, approve), 404);
      await assert.rejects(a.call("reviewDecision", pending.get(approve), revision, "approve", true), /forbidden/);
      await assert.rejects(a.call("reviewDecision", pending.get(approve), revision - 1, "approve"), /conflict/);
      await a.call("setActorStatus", "disabled");
      await assert.rejects(a.call("reviewDecision", pending.get(revoked), revision, "approve"), /forbidden/);
      await a.call("setActorStatus", "active");
      assert.equal((await a.call("reviewDecision", pending.get(reject), revision, "reject")).decision, "reject");
      assert.equal(await probe(b.port, reject), 404);
      assert.equal((await a.call("reviewDecision", pending.get(approve), revision, "approve")).decision, "approve");
      await converge(b, revision + 1, 15000);
      assert.equal(await probe(b.port, approve), 403);
      assert.equal(await probe(b.port, reject), 404);
      const after = await a.call("reviews");
      assert.deepEqual(
        after.items.map(item => item.path),
        [revoked]
      );
      assert.equal(await AuditLog.countDocuments({ action: "security.url_blocklist_signal_approve.result" }), 1);
      assert.equal(await AuditLog.countDocuments({ action: "security.url_blocklist_signal_reject.result" }), 1);
      await a.call("heartbeat", "fixture-a");
      await b.call("heartbeat", "fixture-b");
      const changed = await a.call("configure", { ...input, revision: after.revision });
      assert.deepEqual((await a.call("reviews")).items, []);
      await assert.rejects(a.call("reviewDecision", pending.get(revoked), changed.revision, "approve"), /conflict/);
    });
    await t.test("timed Exact rules require capability 4 and remove both bound edge targets after expiry", async () => {
      const initial = (await a.call("status")).verified;
      await converge(b, initial);
      await a.call("heartbeat", "fixture-a");
      await b.call("heartbeat", "fixture-b", 3);
      const path = "/timed-edge-fixture";
      const expiresAt = new Date(Date.now() + 18000).toISOString();
      const input = { revision: initial, rule: { ...multi, path, expiresAt } };
      await a.call("setEdgeExpiry", false);
      await assert.rejects(a.call("publish", "create", input), /edge_expiry_disabled/);
      await a.call("setEdgeExpiry", true);
      await assert.rejects(a.call("publish", "create", input), /v2_fleet_required/);
      await b.call("heartbeat", "fixture-b");
      const saved = await a.call("publish", "create", input);
      assert.equal(await probe(a.port, path), 403);
      await verifyDelivery(saved.revision, ["/.git/config", path]);
      await a.call("setEdgeExpiry", false);
      await converge(a, saved.revision + 1, 28000);
      await converge(b, saved.revision + 1);
      assert.equal(await probe(b.port, path), 404);
      await verifyDelivery(saved.revision + 1, ["/.git/config"]);
      const expired = (await a.call("dashboard")).items.find(item => item.path === path);
      assert.equal(expired.enabled, false);
      assert.equal(expired.expiredRevision, saved.revision + 1);
      assert.equal(expired.expiredTargets.length, 2);
      assert.equal(await AuditLog.countDocuments({ action: "security.url_blocklist_expire.result" }), 1);
    });
    await t.test("partial wildcard publication fences old readers and restores the prior policy", async () => {
      const revision = (await a.call("status")).verified;
      await converge(b, revision);
      await a.call("heartbeat", "fixture-a");
      await b.call("heartbeat", "fixture-b", 5);
      const rule = { host: hostname, path: "/release-*.txt", matchType: "wildcard", enabled: true, layers: ["system"] };
      const input = { revision, rule };
      await assert.rejects(
        a.call("publish", "create", { revision, rule: { ...rule, layers: ["nginx"] } }),
        /unsupported_edge_rule/
      );
      await assert.rejects(a.call("publish", "create", input), /v2_fleet_required/);
      await b.call("heartbeat", "fixture-b");
      const saved = await a.call("publish", "create", input);
      await converge(b, saved.revision);
      assert.equal(await probe(b.port, "/release-example.txt?ok"), 403);
      assert.equal(await probe(b.port, "/release-/example.txt"), 404);
      await a.call("heartbeat", "fixture-a");
      await b.call("heartbeat", "fixture-b", 5);
      await assert.rejects(
        a.call("publish", "create", {
          revision: saved.revision,
          rule: { ...rule, path: "/exact-with-partial-policy", matchType: "exact" }
        }),
        /v2_fleet_required/
      );
      const restored = await a.call("publish", "restore", { revision: saved.revision, restore: revision });
      await converge(b, restored.revision);
      assert.equal(await probe(b.port, "/release-example.txt"), 404);
    });
    await t.test("251 and 1000 rules require capability 5 and survive reload and restore", async () => {
      for (const size of [251, 1000]) {
        const revision = (await a.call("status")).verified;
        await converge(b, revision);
        const previous = await Snapshot.findById(revision).lean();
        const count = size - previous.rules.length;
        assert.ok(count > 0);
        const path = "/large-policy-fixture/" + size + "/";
        const content = JSON.stringify(
          Array.from({ length: count }, (_, i) => ({ host: hostname, path: path + i, enabled: true }))
        );
        const input = { revision, format: "json", content, confirmed: true };
        await a.call("heartbeat", "fixture-a");
        await b.call("heartbeat", "fixture-b", 4);
        await assert.rejects(a.call("importRules", input, true), /v2_fleet_required/);
        await b.call("heartbeat", "fixture-b", 5);
        const preview = await a.call("importRules", input, false);
        assert.equal(preview.errors.length, 0);
        assert.equal(preview.items.length, count);
        const saved = await a.call("importRules", input, true);
        await converge(b, saved.revision);
        assert.equal((await Snapshot.findById(saved.revision).lean()).rules.length, size);
        await b.call("pause");
        await b.call("resume");
        await converge(b, saved.revision);
        assert.equal(await probe(b.port, path + (count - 1)), 403);
        const restored = await a.call("publish", "restore", { revision: saved.revision, restore: revision });
        await converge(b, restored.revision);
        assert.equal(await probe(b.port, path + (count - 1)), 404);
      }
    });
    await t.test("regex snapshots require capability 7 and the previous snapshot remains restorable", async () => {
      const revision = (await a.call("status")).verified;
      await converge(b, revision);
      await a.call("heartbeat", "fixture-a");
      await b.call("heartbeat", "fixture-b", 6);
      const rule = { host: hostname, path: String.raw`/releases/[a-z]+\.zip`, matchType: "regex", enabled: true };
      await assert.rejects(a.call("publish", "create", { revision, rule }), /v2_fleet_required/);
      await b.call("heartbeat", "fixture-b");
      const saved = await a.call("publish", "create", { revision, rule });
      await converge(b, saved.revision);
      assert.equal(await probe(b.port, "/releases/next.zip?direct=1"), 403);
      assert.equal(await probe(b.port, "/releases/next.zip.bak"), 404);
      const restored = await a.call("publish", "restore", { revision: saved.revision, restore: revision });
      await converge(b, restored.revision);
      assert.equal(await probe(b.port, "/releases/next.zip"), 404);
    });
  }
);
