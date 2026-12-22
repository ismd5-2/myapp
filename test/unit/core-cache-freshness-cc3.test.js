const test = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const cache = require("../../services/cache");

let sequence = 0;
const ns = suffix => "public.cc3_" + process.pid + "_" + ++sequence + "_" + suffix;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => {
  let resolve;
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
};
async function until(predicate, timeoutMs = 1500) {
  const started = performance.now();
  while (!predicate()) {
    if (performance.now() - started > timeoutMs) throw new Error("condition never became true");
    await wait(10);
  }
}

test("CC3 rejects SWR on private namespaces, invalid TTL and refresh budgets", () => {
  for (const namespace of [
    "users",
    "config",
    "permissions.roles",
    "wallet",
    "auth.sessions",
    "announcementTemplate",
    "private.profile"
  ]) {
    assert.throws(() => cache.configure(namespace, { ttlMs: 100, staleMs: 200 }), /SWR is allowed only/);
  }
  assert.throws(() => cache.configure(ns("zero"), { ttlMs: 0, staleMs: 10 }), /Invalid cache staleMs/);
  assert.throws(() => cache.configure(ns("jitter"), { jitterPct: 0.8 }), /Invalid cache jitterPct/);
  assert.throws(() => cache.configure(ns("budget"), { maxRefreshes: 0 }), /Invalid cache maxRefreshes/);
  assert.throws(() => cache.configure(ns("timeout"), { refreshTimeoutMs: 50 }), /Invalid cache refreshTimeoutMs/);
});

test("CC3 jitter reduces TTL and does not extend the user-configured expiry", () => {
  const namespace = ns("jitter");
  cache.configure(namespace, { ttlMs: 120, jitterPct: 0.5 });
  const initialNow = Date.now;
  const initialRandom = Math.random;
  const epoch = 1900000000000;
  try {
    Date.now = () => epoch;
    Math.random = () => 1;
    cache.set(namespace, "key", "value");
    Date.now = () => epoch + 59;
    assert.equal(cache.peek(namespace, "key"), "value");
    Date.now = () => epoch + 61;
    assert.equal(cache.peek(namespace, "key"), undefined);
  } finally {
    Date.now = initialNow;
    Math.random = initialRandom;
    cache.clear(namespace);
  }
});

test("CC3 serves stale only via remember and refreshes in background once", async t => {
  const namespace = ns("refresh");
  const unblock = deferred();
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.after(() => {
    unblock.resolve();
    cache.clear(namespace);
  });
  cache.configure(namespace, { ttlMs: 30, staleMs: 220, refreshTimeoutMs: 1000 });
  cache.set(namespace, "a", "old");
  // Keep the refreshed value fresh while the runner schedules background work.
  now += 45;
  assert.equal(cache.get(namespace, "a"), undefined);
  const entered = deferred();
  let producers = 0;
  const producer = async () => {
    producers += 1;
    entered.resolve();
    await unblock.promise;
    return "new";
  };
  const first = await cache.remember(namespace, "a", producer);
  assert.equal(first, "old");
  await entered.promise;
  assert.equal(await cache.remember(namespace, "a", producer), "old");
  assert.equal(producers, 1);
  assert.equal(cache.stats().refreshing, 1);
  unblock.resolve();
  await until(() => cache.peek(namespace, "a") === "new");
  assert.equal(cache.get(namespace, "a"), "new");
  const m = cache.stats().items.find(x => x.namespace === namespace);
  assert.equal(m.refreshes, 1);
  assert.ok(m.staleHits >= 2);
});

test("CC3 hard expiry stops serving stale entirely", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const namespace = ns("hard");
  cache.configure(namespace, { ttlMs: 25, staleMs: 65 });
  cache.set(namespace, "a", "old");
  now += 115;
  let calls = 0;
  const value = await cache.remember(namespace, "a", async () => {
    calls += 1;
    return "fresh";
  });
  assert.equal(value, "fresh");
  assert.equal(calls, 1);
  assert.equal(cache.peek(namespace, "a"), "fresh");
  cache.clear(namespace);
});

test("CC3 invalidation fences a background refresh and preserves explicit set", async t => {
  const namespace = ns("invalidation");
  const entered = deferred();
  const finish = deferred();
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  t.after(() => {
    finish.resolve();
    cache.clear(namespace);
  });
  cache.configure(namespace, { ttlMs: 25, staleMs: 240 });
  cache.set(namespace, "a", "old");
  now += 40;
  assert.equal(
    await cache.remember(namespace, "a", async () => {
      entered.resolve();
      await finish.promise;
      return "obsolete";
    }),
    "old"
  );
  await entered.promise;
  cache.set(namespace, "a", "current", { ttlMs: 200 });
  finish.resolve();
  await until(() => cache.stats().refreshing === 0);
  now += 199;
  assert.equal(cache.peek(namespace, "a"), "current");
  now += 1;
  assert.equal(cache.peek(namespace, "a"), undefined);
});

test("CC3 aborts a hung refresh, preserves stale and increments timeout metric", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const namespace = ns("timeout");
  cache.configure(namespace, { ttlMs: 25, staleMs: 300, refreshTimeoutMs: 100 });
  cache.set(namespace, "a", "old");
  now += 40;
  let aborted = false;
  assert.equal(
    await cache.remember(namespace, "a", async ({ signal }) => {
      signal.addEventListener(
        "abort",
        () => {
          aborted = true;
        },
        { once: true }
      );
      return new Promise(() => {});
    }),
    "old"
  );
  await until(() => cache.stats().refreshing === 0, 1000);
  const m = cache.stats().items.find(x => x.namespace === namespace);
  assert.equal(m.refreshTimeouts, 1);
  assert.equal(m.refreshErrors, 1);
  assert.equal(aborted, true);
  assert.equal(await cache.remember(namespace, "a", async () => "new"), "old");
  cache.clear(namespace);
});

test("CC3 maxRefreshes bounds background producer concurrency", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const namespace = ns("budget");
  cache.configure(namespace, { ttlMs: 25, staleMs: 250, maxRefreshes: 1, refreshTimeoutMs: 1000 });
  cache.set(namespace, "a", "old-a");
  cache.set(namespace, "b", "old-b");
  now += 40;
  const entered = deferred();
  const finish = deferred();
  assert.equal(
    await cache.remember(namespace, "a", async () => {
      entered.resolve();
      await finish.promise;
      return "fresh-a";
    }),
    "old-a"
  );
  await entered.promise;
  let otherCalls = 0;
  assert.equal(
    await cache.remember(namespace, "b", async () => {
      otherCalls++;
      return "fresh-b";
    }),
    "old-b"
  );
  assert.equal(otherCalls, 0);
  assert.equal(cache.stats().items.find(x => x.namespace === namespace).refreshSkipped, 1);
  finish.resolve();
  await until(() => cache.stats().refreshing === 0);
  cache.clear(namespace);
});

test("CC3 still preserves existing CC2 users namespace semantics and defaults", () => {
  const config = cache.configure("users", { ttlMs: 300000, maxEntries: 5000 });
  assert.equal(config.staleMs, 0);
  assert.equal(config.jitterPct, 0);
});

test("CC3 refuses infinite per-entry TTL under SWR policy", () => {
  const namespace = ns("infinite");
  cache.configure(namespace, { ttlMs: 100, staleMs: 200 });
  assert.throws(() => cache.set(namespace, "a", "forever", { ttlMs: 0 }), /finite hard TTL/);
  cache.clear(namespace);
});

test("CC3 bounds lock acquisition even if the Redis promise never resolves", async t => {
  const driverPath = require.resolve("../../services/cacheRedis");
  const cachePath = require.resolve("../../services/cache");
  const original = require(driverPath);
  const driver = {
    ready: () => true,
    singleflightReady: () => true,
    acquire: () => new Promise(() => {}),
    get: async () => ({ found: false }),
    set: async () => {},
    remove: async () => {},
    clear: async () => {},
    stats: () => ({ configured: true, connected: true, singleflightEnabled: true }),
    init: async () => {},
    stop: async () => {},
    ping: async () => {}
  };
  let isolated;
  try {
    require.cache[driverPath].exports = { createRedisDriver: () => driver };
    delete require.cache[cachePath];
    isolated = require(cachePath);
  } finally {
    require.cache[driverPath].exports = original;
    delete require.cache[cachePath];
  }
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const namespace = ns("stalled");
  isolated.configure(namespace, { ttlMs: 20, staleMs: 240, refreshTimeoutMs: 100 });
  isolated.set(namespace, "k", "old");
  now += 35;
  assert.equal(await isolated.remember(namespace, "k", async () => "unexpected"), "old");
  await until(() => isolated.stats().refreshing === 0, 1200);
  const m = isolated.stats().items.find(x => x.namespace === namespace);
  assert.equal(m.refreshTimeouts, 1);
  assert.equal(m.refreshErrors, 1);
  assert.equal(isolated.stats().refreshing, 0);
  isolated.clear(namespace);
  await isolated.stop();
});
