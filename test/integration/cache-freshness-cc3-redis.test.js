const test = require("node:test");
const assert = require("node:assert/strict");
const { createRedisDriver } = require("../../services/cacheRedis");

const redisUrl = process.env.CC3_REDIS_URL;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, timeoutMs = 2500) {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error("Redis CC3 refresh did not complete");
    await wait(15);
  }
}
function cacheWithDriver(driver) {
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
  "CC3 Redis: opt-in public SWR refresh has one distributed owner and finite hard TTL",
  { skip: !redisUrl },
  async () => {
    const env = {
      CACHE_DRIVER: "redis",
      CACHE_DISTRIBUTED_SINGLEFLIGHT: "true",
      REDIS_URL: redisUrl,
      REDIS_PREFIX: "cc3_" + process.pid + "_" + Date.now()
    };
    const first = createRedisDriver({ env, instanceId: "cc3-first" });
    const second = createRedisDriver({ env, instanceId: "cc3-second" });
    const left = cacheWithDriver(first);
    const right = cacheWithDriver(second);
    await Promise.all([left.init(), right.init()]);
    const refresh = Promise.withResolvers();
    try {
      const ns = "public.cc3.integration";
      for (const cache of [left, right])
        cache.configure(ns, {
          ttlMs: 65,
          staleMs: 450,
          maxEntries: 10,
          maxRefreshes: 2,
          refreshTimeoutMs: 1500
        });
      let created = 0;
      assert.equal(
        await left.remember(
          ns,
          "key",
          async () => {
            created += 1;
            return "old";
          },
          { distributed: true }
        ),
        "old"
      );
      assert.equal(created, 1);
      assert.equal(await right.remember(ns, "key", async () => "unexpected", { distributed: true }), "old");
      await wait(90);
      assert.equal(left.get(ns, "key"), undefined);
      assert.equal(right.get(ns, "key"), undefined);
      let producers = 0;
      const producer = async () => {
        producers += 1;
        await refresh.promise;
        return "new";
      };
      const results = await Promise.all(
        Array.from({ length: 100 }, (_, i) =>
          (i % 2 === 0 ? left : right).remember(ns, "key", producer, { distributed: true })
        )
      );
      assert.equal(results.filter(v => v !== "old").length, 0);
      // Keep the winner in flight until the other node actually loses the lease.
      const skipped = cache => cache.stats().items.find(item => item.namespace === ns).refreshSkipped;
      await until(() => producers > 0 && skipped(left) + skipped(right) > 0);
      refresh.resolve();
      await until(async () => (await first.get(ns, "key")).value === "new");
      assert.equal(producers, 1);
      assert.equal((await second.get(ns, "key")).value, "new");
      assert.equal(first.stats().lockCommits + second.stats().lockCommits, 2);
      assert.equal(left.stats().items.find(x => x.namespace === ns).staleHits > 0, true);
    } finally {
      refresh.resolve();
      await Promise.all([left.stop(), right.stop()]);
    }
  }
);

test("CC3 Redis: a namespace mutation fences a concurrent SWR refresh", { skip: !redisUrl }, async () => {
  const env = {
    CACHE_DRIVER: "redis",
    CACHE_DISTRIBUTED_SINGLEFLIGHT: "true",
    REDIS_URL: redisUrl,
    REDIS_PREFIX: "cc3_fence_" + process.pid + "_" + Date.now()
  };
  const first = createRedisDriver({ env, instanceId: "cc3-first" });
  const second = createRedisDriver({ env, instanceId: "cc3-second" });
  const left = cacheWithDriver(first);
  await Promise.all([left.init(), second.init()]);
  try {
    const ns = "public.cc3.fence";
    left.configure(ns, { ttlMs: 40, staleMs: 350, refreshTimeoutMs: 1000 });
    left.set(ns, "k", "old");
    await first.flush();
    await wait(60);
    let started;
    let finish;
    const entered = new Promise(resolve => {
      started = resolve;
    });
    const released = new Promise(resolve => {
      finish = resolve;
    });
    assert.equal(
      await left.remember(
        ns,
        "k",
        async () => {
          started();
          await released;
          return "obsolete";
        },
        { distributed: true }
      ),
      "old"
    );
    await entered;
    second.remove(ns, "k");
    await second.flush();
    finish();
    await until(async () => left.stats().refreshing === 0);
    assert.equal((await first.get(ns, "k")).found, false);
  } finally {
    await Promise.all([left.stop(), second.stop()]);
  }
});

test("CC3 cold L1 hydrates stale L2 and immediately schedules refresh", { skip: !redisUrl }, async () => {
  const env = {
    CACHE_DRIVER: "redis",
    CACHE_DISTRIBUTED_SINGLEFLIGHT: "true",
    REDIS_URL: redisUrl,
    REDIS_PREFIX: "cc3_cold_" + process.pid + "_" + Date.now()
  };
  const first = createRedisDriver({ env, instanceId: "cold-a" });
  const second = createRedisDriver({ env, instanceId: "cold-b" });
  const left = cacheWithDriver(first);
  const right = cacheWithDriver(second);
  await Promise.all([left.init(), right.init()]);
  try {
    const ns = "public.cc3.cold";
    for (const cache of [left, right]) cache.configure(ns, { ttlMs: 60, staleMs: 400, refreshTimeoutMs: 1000 });
    left.set(ns, "key", "old");
    await first.flush();
    await wait(85);
    let producers = 0;
    const response = await right.remember(
      ns,
      "key",
      async () => {
        producers += 1;
        return "refreshed";
      },
      { distributed: true }
    );
    assert.equal(response, "old");
    await until(async () => (await second.get(ns, "key")).value === "refreshed");
    assert.equal(producers, 1);
    assert.equal(right.stats().items.find(x => x.namespace === ns).staleHits, 1);
  } finally {
    await Promise.all([left.stop(), right.stop()]);
  }
});
