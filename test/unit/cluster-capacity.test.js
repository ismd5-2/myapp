const test = require("node:test");
const assert = require("node:assert/strict");
const cluster = require("../../services/clusterCapacity");

function sample(at, count, duration, rate, backlog = 7) {
  const histogram = cluster.BOUNDS.map(() => 0);
  histogram[cluster.BOUNDS.findIndex(bound => duration <= bound)] = count;
  return {
    measuredAt: new Date(at).toISOString(),
    settings: { minSamples: 1, slo: { auth: { targetPct: 99, errorRatePct: 2, p95Ms: 800 } } },
    slo: { auth: { samples: count, errors: 0, ratePerSecond: rate, histogram } },
    release: { coreVersion: "test", releaseSha: "a".repeat(40) },
    clusterTransport: { configured: true, connected: true },
    capacity: {
      requestRatePerSecond: rate,
      socketConnections: count,
      process: { rssMb: 100, heapUsedMb: 50 },
      eventLoop: { p95Ms: 5 },
      jobs: { backlog },
      webhooks: { backlog: 2 }
    }
  };
}

test("cluster merges distributions with counts; shared backlog is read once", () => {
  const now = Date.now(),
    a = sample(now, 100, 10, 4),
    b = sample(now, 1, 3000, 8);
  const value = cluster.aggregate(
    [
      { summary: a, measuredAt: a.measuredAt },
      { summary: b, measuredAt: b.measuredAt }
    ],
    a,
    now,
    2
  );
  assert.equal(value.slo.auth.samples, 101);
  assert.equal(value.slo.auth.latency.p95Ms, 10);
  assert.equal(value.slo.auth.latency.p99Ms, 10);
  assert.equal(value.capacity.requestRatePerSecond, 12);
  assert.equal(value.capacity.socketConnections, 101);
  assert.equal(value.capacity.jobs.backlog, 7);
  assert.equal(value.cluster.status, "healthy");
  assert.equal(JSON.stringify(value.cluster.nodes).includes("histogram"), false);
});

test("stale/future nodes cannot inflate totals; missing and Redis fallback stay visible", () => {
  const now = Date.now(),
    a = sample(now, 20, 50, 2),
    old = sample(now - cluster.STALE_MS - 1, 200, 50, 50);
  a.clusterTransport.connected = false;
  const value = cluster.aggregate(
    [
      { summary: a, measuredAt: a.measuredAt },
      { summary: old, measuredAt: old.measuredAt }
    ],
    a,
    now,
    2
  );
  assert.equal(value.capacity.requestRatePerSecond, 2);
  assert.equal(value.cluster.missingNodes, 1);
  assert.equal(value.cluster.nodes[1].state, "stale");
  assert.equal(value.cluster.status, "degraded");
  const future = sample(now + 10000, 100, 50, 20);
  assert.equal(cluster.aggregate([{ summary: future, measuredAt: future.measuredAt }], a, now).cluster.activeNodes, 0);
});

test("histogram overflow remains unknown latency with breach, and version drift degrades cluster", () => {
  const now = Date.now(),
    a = sample(now, 50, 130000, 1),
    b = sample(now, 1, 1, 1);
  b.release.releaseSha = "b".repeat(40);
  const value = cluster.aggregate(
    [
      { summary: a, measuredAt: a.measuredAt },
      { summary: b, measuredAt: b.measuredAt }
    ],
    a,
    now,
    2
  );
  assert.equal(value.slo.auth.latency.p95Ms, null);
  assert.equal(value.slo.auth.overflow, true);
  assert.equal(value.slo.auth.status, "breach");
  assert.equal(value.cluster.status, "degraded");
});

module.exports = { sample };

test("resync rejects a failed rebuild, retries, and fences producers started before invalidation", async () => {
  const cache = require("../../services/cache");
  let finish;
  let started;
  const producerStarted = new Promise(resolve => {
    started = resolve;
  });
  let producerCalls = 0;
  const pending = cache.remember("r4-race", "value", async () => {
    producerCalls += 1;
    if (producerCalls > 1) return "fresh";
    return new Promise(resolve => {
      finish = resolve;
      started();
    });
  });
  // Wait until the producer has actually started: the CC1 Redis write barrier
  // adds an async step even when Redis is not configured.
  await producerStarted;
  let fail = true;
  cache.registerRebuilder("r4-race", async () => {
    if (fail) {
      fail = false;
      throw new Error("temporary source failure");
    }
    cache.set("r4-race", "value", "fresh");
  });
  await assert.rejects(cache.resync(), /temporary source failure/);
  finish("stale");
  // CC1 retries invalidated producers rather than returning/caching obsolete
  // data. A later successful resync must still rebuild the namespace.
  assert.equal(await pending, "fresh");
  assert.equal(producerCalls, 2);
  assert.equal(cache.get("r4-race", "value"), "fresh");
  await cache.resync();
  assert.equal(cache.get("r4-race", "value"), "fresh");
});

test("a Redis reconnect during reconciliation cannot certify the older epoch", async () => {
  const { EventEmitter } = require("node:events");
  const clients = [];
  class Redis extends EventEmitter {
    constructor() {
      super();
      clients.push(this);
      this.isReady = false;
    }
    async connect() {
      this.isReady = true;
      this.emit("ready");
    }
    duplicate() {
      return new Redis();
    }
    async subscribe() {}
    async unsubscribe() {}
    async ping() {}
    destroy() {
      this.isReady = false;
    }
  }
  const driver = require("../../services/realtimeCluster").createRealtimeCluster({
    env: { REALTIME_DRIVER: "redis", REDIS_URL: "redis://fixture" },
    createClient: () => new Redis()
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  let finish,
    calls = 0;
  const reconcile = async () => {
    if (++calls === 1)
      await new Promise(resolve => {
        finish = resolve;
      });
  };
  try {
    await driver.init();
    driver.setReconnectHandler(reconcile);
    await flush();
    clients[1].isReady = false;
    clients[1].emit("reconnecting");
    clients[1].isReady = true;
    clients[1].emit("ready");
    finish();
    await flush();
    assert.equal(driver.stats().resyncStatus, "pending");
    driver.setReconnectHandler(reconcile);
    await flush();
    assert.equal(calls, 2);
    assert.equal(driver.stats().resyncStatus, "ready");
  } finally {
    await driver.stop();
  }
});
