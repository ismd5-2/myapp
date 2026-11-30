const test = require("node:test");
const assert = require("node:assert/strict");
const { createRedisDriver } = require("../../services/cacheRedis");

const url = process.env.CC2_REDIS_URL;
const settings = () => ({
  CACHE_DRIVER: "redis",
  CACHE_DISTRIBUTED_SINGLEFLIGHT: "true",
  REDIS_URL: url,
  REDIS_PREFIX: "cc2_" + process.pid + "_" + Date.now()
});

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
  "real Redis: rebuild receipts separate processed peers from subscribers without a reply",
  { skip: !url },
  async () => {
    require("../../services/realtime");
    const env = settings();
    const origin = isolatedCache(createRedisDriver({ env, instanceId: "origin" }));
    const peer = isolatedCache(createRedisDriver({ env, instanceId: "peer" }));
    const legacy = createRedisDriver({ env, instanceId: "legacy" });
    await Promise.all([origin.init(), peer.init(), legacy.init()]);
    try {
      peer.set("rebuild-fixture", "key", "old");
      const result = await origin.rebuildGroupWithReport("rebuild-fixture", () => {});
      assert.equal(result.shared.state, "published");
      assert.equal(result.shared.recipients, 3);
      assert.equal(result.shared.expectedPeers, 2);
      assert.deepEqual(
        result.shared.peers.map(({ instanceId, outcome }) => [instanceId, outcome]),
        [["peer", "applied"]]
      );
      assert.equal(peer.peek("rebuild-fixture", "key"), undefined);
      peer.registerRebuilder("rebuild-fixture", async () => {
        throw new Error("fixture reload failed");
      });
      await legacy.stop();
      const failed = await origin.rebuildGroupWithReport("rebuild-fixture", () => {});
      assert.equal(failed.shared.expectedPeers, 1);
      assert.equal(failed.shared.peers[0].outcome, "failed");
    } finally {
      await Promise.all([origin.stop(), peer.stop(), legacy.stop()]);
    }
  }
);

test("real Redis: ownership, key revision, namespace epoch and expired-token fencing", { skip: !url }, async () => {
  const env = settings();
  const a = createRedisDriver({ env, instanceId: "a" });
  const b = createRedisDriver({ env, instanceId: "b" });
  await Promise.all([a.init(), b.init()]);
  try {
    assert.equal(a.singleflightReady(), true);
    const first = await a.acquire("probe", "key");
    assert.ok(first?.token);
    assert.equal(await b.acquire("probe", "key"), null);
    assert.equal(await a.commit("probe", "key", first, "one", 5000), true);
    assert.equal((await b.get("probe", "key")).value, "one");

    const second = await a.acquire("probe", "key");
    assert.ok(second?.token);
    b.set("probe", "key", "explicit", 5000);
    await b.flush();
    assert.equal(await a.commit("probe", "key", second, "stale", 5000), false);
    assert.equal((await b.get("probe", "key")).value, "explicit");
    await a.release("probe", "key", second.token);

    const third = await a.acquire("probe", "key");
    b.clear("probe");
    await b.flush();
    assert.equal(await a.commit("probe", "key", third, "stale-after-clear", 5000), false);
    await a.release("probe", "key", third.token);
    assert.equal((await b.get("probe", "key")).found, false);

    const expired = await a.acquire("probe", "expiring", 1000);
    assert.ok(expired);
    await new Promise(resolve => setTimeout(resolve, 1100));
    const recovered = await b.acquire("probe", "expiring", 15000);
    assert.ok(recovered);
    assert.equal(await a.release("probe", "expiring", expired.token), false);
    assert.equal(await a.commit("probe", "expiring", expired, "stale", 5000), false);
    assert.equal(await b.commit("probe", "expiring", recovered, "new", 5000), true);
    assert.equal((await a.get("probe", "expiring")).value, "new");
  } finally {
    await Promise.all([a.stop(), b.stop()]);
  }
});

test("real Redis: two independent local caches trigger exactly one producer", { skip: !url }, async () => {
  const env = settings();
  const first = createRedisDriver({ env, instanceId: "n1" });
  const second = createRedisDriver({ env, instanceId: "n2" });
  const left = isolatedCache(first);
  const right = isolatedCache(second);
  await Promise.all([left.init(), right.init()]);
  try {
    left.configure("users", { ttlMs: 30000, maxEntries: 100 });
    right.configure("users", { ttlMs: 30000, maxEntries: 100 });
    let producers = 0;
    const producer = async () => {
      producers += 1;
      await new Promise(resolve => setTimeout(resolve, 180));
      return { ok: true, source: "db" };
    };
    const results = await Promise.all(
      Array.from({ length: 1000 }, (_, i) =>
        (i % 2 === 0 ? left : right).remember("users", "shared", producer, { distributed: true })
      )
    );
    for (const value of results) assert.deepEqual(value, { ok: true, source: "db" });
    assert.equal(producers, 1);
    assert.equal((await second.get("users", "shared")).value.ok, true);
    assert.ok(first.stats().locksAcquired + second.stats().locksAcquired >= 1);
    assert.equal(first.stats().lockCommits + second.stats().lockCommits, 1);
  } finally {
    await Promise.all([left.stop(), right.stop()]);
  }
});

test("real Redis: bounded contention returns 503 without a second producer", { skip: !url }, async () => {
  const env = settings();
  const owner = createRedisDriver({ env, instanceId: "owner" });
  const waiter = createRedisDriver({ env, instanceId: "waiter" });
  const cache = isolatedCache(waiter);
  await Promise.all([owner.init(), cache.init()]);
  try {
    const locked = await owner.acquire("users", "blocked");
    assert.ok(locked);
    let producerCalls = 0;
    await assert.rejects(
      cache.remember(
        "users",
        "blocked",
        async () => {
          producerCalls += 1;
          return "unexpected";
        },
        { distributed: true, distributedWaitMs: 500 }
      ),
      error => error.code === "CACHE_REFRESH_BUSY" && error.statusCode === 503
    );
    assert.equal(producerCalls, 0);
    assert.equal(await owner.release("users", "blocked", locked.token), true);
  } finally {
    await Promise.all([owner.stop(), cache.stop()]);
  }
});
