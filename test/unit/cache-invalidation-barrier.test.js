const test = require("node:test");
const assert = require("node:assert/strict");

function deferred() {
  let resolve;
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function isolatedCache(driver) {
  // Fresh cache module with an injected L2 driver; no network/service needed.
  const redisPath = require.resolve("../../services/cacheRedis");
  const cachePath = require.resolve("../../services/cache");
  const original = require(redisPath);
  try {
    require.cache[redisPath].exports = { createRedisDriver: () => driver };
    delete require.cache[cachePath];
    return require(cachePath);
  } finally {
    require.cache[redisPath].exports = original;
    delete require.cache[cachePath];
  }
}

test("remember waits for an in-flight Redis remove before reading L2", async () => {
  const release = deferred();
  const entered = deferred();
  let remoteGets = 0;
  let producers = 0;
  let remoteValue = "stale";
  const driver = {
    ready: () => true,
    get: async () => {
      remoteGets += 1;
      return remoteValue === undefined ? { found: false } : { found: true, value: remoteValue, ttlMs: 1000 };
    },
    remove: async () => {
      entered.resolve();
      await release.promise;
      remoteValue = undefined;
    },
    set: async () => {},
    clear: async () => {},
    stats: () => ({ configured: true, connected: true }),
    init: async () => {},
    stop: async () => {},
    ping: async () => {}
  };
  const cache = isolatedCache(driver);
  cache.remove("test.cc1", "key");
  await entered.promise;
  const result = cache.remember("test.cc1", "key", async () => {
    producers += 1;
    return "fresh";
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(remoteGets, 0);
  assert.equal(producers, 0);
  // Once the queued deletion completes, the L2 miss must use the fresh producer.
  release.resolve();
  assert.equal(await result, "fresh");
  assert.equal(remoteGets, 1);
  assert.equal(producers, 1);
});

test("remember waits for an in-flight namespace clear before reading L2", async () => {
  const release = deferred();
  const entered = deferred();
  let remoteGets = 0;
  const driver = {
    ready: () => true,
    get: async () => {
      remoteGets += 1;
      return { found: false };
    },
    clear: async () => {
      entered.resolve();
      await release.promise;
    },
    set: async () => {},
    remove: async () => {},
    stats: () => ({ configured: true, connected: true }),
    init: async () => {},
    stop: async () => {},
    ping: async () => {}
  };
  const cache = isolatedCache(driver);
  cache.clear("test.cc1");
  await entered.promise;
  const result = cache.remember("test.cc1", "key", async () => "fresh");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(remoteGets, 0);
  release.resolve();
  assert.equal(await result, "fresh");
  assert.equal(remoteGets, 1);
});

test("a delayed remote GET cannot undo a newer local set", async () => {
  const release = deferred();
  const entered = deferred();
  const driver = {
    ready: () => true,
    get: async () => {
      entered.resolve();
      await release.promise;
      return { found: true, value: "old", ttlMs: 1000 };
    },
    set: async () => {},
    clear: async () => {},
    remove: async () => {},
    stats: () => ({ configured: true, connected: true }),
    init: async () => {},
    stop: async () => {},
    ping: async () => {}
  };
  const cache = isolatedCache(driver);
  const result = cache.remember("test.cc1", "key", async () => "should-not-run");
  await entered.promise;
  cache.set("test.cc1", "key", "new");
  release.resolve();
  assert.equal(await result, "new");
  assert.equal(cache.peek("test.cc1", "key"), "new");
});

test("a Pub/Sub key invalidation fences a producer already running in L1", async () => {
  const entered = deferred();
  const release = deferred();
  let onInvalidate;
  let calls = 0;
  const driver = {
    ready: () => false,
    init: async ({ onInvalidate: receive }) => {
      onInvalidate = receive;
    },
    get: async () => ({ found: false }),
    set: async () => {},
    remove: async () => {},
    clear: async () => {},
    stats: () => ({ configured: true, connected: false }),
    stop: async () => {},
    ping: async () => {}
  };
  const cache = isolatedCache(driver);
  await cache.init();
  const result = cache.remember("test.cc1", "key", async () => {
    calls += 1;
    if (calls === 1) {
      entered.resolve();
      await release.promise;
      return "obsolete";
    }
    return "fresh";
  });
  await entered.promise;
  await onInvalidate({ op: "key", namespace: "test.cc1", key: "key" });
  release.resolve();
  assert.equal(await result, "fresh");
  assert.equal(calls, 2);
  assert.equal(cache.peek("test.cc1", "key"), "fresh");
  await cache.stop();
});

test("CC2: Redis loss during lease acquisition falls back to L1 only", async () => {
  let connected = true;
  let remoteWrites = 0;
  const driver = {
    ready: () => connected,
    singleflightReady: () => connected,
    get: async () => ({ found: false }),
    acquire: async () => {
      connected = false;
      throw new Error("Redis connection dropped");
    },
    set: async () => {
      remoteWrites += 1;
    },
    remove: async () => {},
    clear: async () => {},
    stats: () => ({ configured: true, connected, singleflightEnabled: true }),
    init: async () => {},
    stop: async () => {},
    ping: async () => {}
  };
  const cache = isolatedCache(driver);
  const value = await cache.remember("test.cc2", "key", async () => "from-db", { distributed: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(value, "from-db");
  assert.equal(cache.peek("test.cc2", "key"), "from-db");
  assert.equal(remoteWrites, 0);
});

test("CC2: lost Redis commit cannot enqueue an unfenced remote cache overwrite", async () => {
  let connected = true;
  let remoteWrites = 0;
  const driver = {
    ready: () => connected,
    singleflightReady: () => connected,
    get: async () => ({ found: false }),
    acquire: async () => ({ token: "test-owner", namespaceVersion: "0", keyVersion: "0", leaseMs: 15000 }),
    renew: async () => true,
    commit: async () => {
      connected = false;
      throw new Error("Redis commit response lost");
    },
    release: async () => false,
    set: async () => {
      remoteWrites += 1;
    },
    remove: async () => {},
    clear: async () => {},
    stats: () => ({ configured: true, connected, singleflightEnabled: true }),
    init: async () => {},
    stop: async () => {},
    ping: async () => {}
  };
  const cache = isolatedCache(driver);
  const value = await cache.remember("test.cc2", "key", async () => "from-db", { distributed: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(value, "from-db");
  assert.equal(cache.peek("test.cc2", "key"), "from-db");
  assert.equal(remoteWrites, 0);
});

test("CC2: Redis unavailable before remember starts never enqueues an unfenced L2 set", async () => {
  let remoteWrites = 0;
  const driver = {
    ready: () => false,
    singleflightReady: () => false,
    stats: () => ({ configured: true, connected: false, singleflightEnabled: true }),
    set: async () => {
      remoteWrites += 1;
    },
    get: async () => ({ found: false }),
    remove: async () => {},
    clear: async () => {},
    init: async () => {},
    stop: async () => {},
    ping: async () => {}
  };
  const cache = isolatedCache(driver);
  assert.equal(await cache.remember("test.cc2", "pre-down", async () => "fresh", { distributed: true }), "fresh");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cache.peek("test.cc2", "pre-down"), "fresh");
  assert.equal(remoteWrites, 0);
});

test("a Redis invalidation during a rebuild refreshes again before acknowledging", async () => {
  const started = deferred(),
    release = deferred();
  let notify,
    reads = 0,
    origin = "first",
    local;
  const cache = isolatedCache({
    stats: () => ({}),
    init: async hooks => {
      notify = hooks.onInvalidate;
    },
    stop: async () => {}
  });
  cache.registerRebuilder("config", async () => {
    const value = origin;
    if (++reads === 1) {
      started.resolve();
      await release.promise;
    }
    local = value;
  });
  await cache.init();
  const event = { op: "namespace", namespace: "config" };
  const first = notify(event);
  await started.promise;
  origin = "second";
  const second = notify(event);
  release.resolve();
  await Promise.all([first, second]);
  assert.equal(local, origin);
  assert.equal(reads, 2);
  await cache.stop();
});
