const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { createClient } = require("redis");
const { EJSON } = require("bson");
const { createRedisDriver } = require("../../services/cacheRedis");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function isolatedCache(driver) {
  const driverPath = require.resolve("../../services/cacheRedis");
  const cachePath = require.resolve("../../services/cache");
  const original = require(driverPath);
  try {
    require.cache[driverPath].exports = { createRedisDriver: () => driver };
    delete require.cache[cachePath];
    return require(cachePath);
  } finally {
    require.cache[driverPath].exports = original;
    delete require.cache[cachePath];
  }
}

test(
  "real TCP half-open Redis bounds cold reads, preserves L1 fallback, resyncs on recovery and cleans expired envelopes",
  { skip: !process.env.CC2_REDIS_URL, timeout: 15000 },
  async () => {
    const upstream = new URL(process.env.CC2_REDIS_URL);
    assert.equal(upstream.hostname, "127.0.0.1", "dedicated loopback test Redis required");
    let blocked = false;
    const links = new Set();
    const proxy = net.createServer(socket => {
      const target = net.connect(Number(upstream.port), upstream.hostname);
      links.add(socket);
      links.add(target);
      socket.on("data", bytes => {
        if (!blocked) target.write(bytes);
      });
      target.on("data", bytes => {
        if (!blocked) socket.write(bytes);
      });
      socket.on("error", () => target.destroy());
      target.on("error", () => socket.destroy());
      socket.on("close", () => {
        links.delete(socket);
        target.destroy();
      });
      target.on("close", () => {
        links.delete(target);
        socket.destroy();
      });
    });
    await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
    const prefix = "deadline_" + process.pid + "_" + Date.now();
    const env = {
      CACHE_DRIVER: "redis",
      CACHE_DISTRIBUTED_SINGLEFLIGHT: "true",
      REDIS_URL: "redis://127.0.0.1:" + proxy.address().port,
      REDIS_PREFIX: prefix
    };
    const driver = createRedisDriver({ env, commandTimeoutMs: 100 });
    const cache = isolatedCache(driver);
    const cluster = require("../../services/realtimeCluster").createRealtimeCluster({ env, commandTimeoutMs: 100 });
    const writer = createClient({ url: process.env.CC2_REDIS_URL });
    try {
      await writer.connect();
      await cache.init();
      assert.equal(driver.ready(), true);
      await cluster.init();
      cache.configure("probe", { ttlMs: 5000 });
      blocked = true;
      const started = Date.now();
      assert.equal(
        await cache.remember("probe", "cold", async () => "local-only", { distributed: true }),
        "local-only"
      );
      assert.ok(Date.now() - started < 1000);
      assert.equal(driver.stats().timeouts, 1);
      assert.equal(await writer.get(prefix + ":cache:probe:" + Buffer.from("cold").toString("base64url")), null);
      assert.equal(cache.peek("probe", "cold"), "local-only");
      const quotaStart = Date.now();
      assert.equal(await cluster.hitRateLimit("probe", 60000), null);
      assert.ok(Date.now() - quotaStart < 1000, "shared rate limiting must not stall the HTTP gateway");
      blocked = false;
      await cluster.init();
      assert.equal((await cluster.hitRateLimit("recovered", 60000)).count, 1);
      for (let tries = 0; tries < 30 && !driver.ready(); tries++) await sleep(100);
      assert.equal(driver.ready(), true, "automatic recovery must establish both links");
      assert.equal(cache.peek("probe", "cold"), undefined, "missed invalidations require L1 resync on recovery");
      const key = prefix + ":cache:probe:" + Buffer.from("expired").toString("base64url");
      await writer.set(key, EJSON.stringify({ value: "old", expiresAt: Date.now() - 1 }), { PX: 5000 });
      const errors = driver.stats().errors;
      assert.deepEqual(await driver.get("probe", "expired"), { found: false });
      await driver.flush();
      assert.equal(await writer.get(key), null);
      assert.equal(driver.stats().errors, errors, "expired cleanup must not raise ReferenceError");
      const replacement = EJSON.stringify({ value: "replacement", expiresAt: Date.now() + 5000 });
      await writer.set(key, EJSON.stringify({ value: "expired", expiresAt: Date.now() - 1 }));
      let intercepted = 0;
      const racing = createRedisDriver({
        env,
        createClient: config => {
          const connection = createClient(config);
          const facade = {};
          Object.defineProperty(facade, "isReady", { get: () => connection.isReady });
          for (const method of ["on", "connect", "ping", "get", "destroy", "subscribe", "unsubscribe"])
            facade[method] = connection[method].bind(connection);
          facade.duplicate = connection.duplicate.bind(connection);
          facade.sendCommand = async (args, options) => {
            if (args[0] === "EVAL" && args[1].includes("== ARGV[1]")) {
              intercepted++;
              await writer.set(args[3], replacement);
            }
            return connection.sendCommand(args, options);
          };
          return facade;
        }
      });
      try {
        await racing.init();
        assert.deepEqual(await racing.get("probe", "expired"), { found: false });
        await racing.flush();
        assert.equal(intercepted, 1);
        assert.equal(await writer.get(key), replacement, "cleanup cannot delete a value replaced after GET");
      } finally {
        await racing.stop();
      }
    } finally {
      await cache.stop();
      await cluster.stop();
      await writer.quit();
      for (const socket of links) socket.destroy();
      await new Promise(resolve => proxy.close(resolve));
    }
  }
);
