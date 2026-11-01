const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("bson");
const { createRedisDriver } = require("../../services/cacheRedis");

class FakeRedis {
  constructor(shared) {
    this.shared = shared;
    this.isReady = false;
    this.listener = null;
  }
  on() {
    return this;
  }
  async connect() {
    this.isReady = true;
    return this;
  }
  async ping() {
    return "PONG";
  }
  duplicate() {
    return new FakeRedis(this.shared);
  }
  async subscribe(channel, listener) {
    this.listener = { channel, listener };
    this.shared.subscribers.add(this);
  }
  async unsubscribe() {
    this.shared.subscribers.delete(this);
    this.listener = null;
  }
  destroy() {
    this.shared.subscribers.delete(this);
    this.isReady = false;
  }
  async publish(channel, message) {
    for (const item of this.shared.subscribers) {
      if (item.listener?.channel === channel) item.listener.listener(message);
    }
    return this.shared.subscribers.size;
  }
  async set(key, value, options = {}) {
    this.shared.values.set(key, {
      value,
      expiresAt: options.PX ? Date.now() + Number(options.PX) : 0
    });
    return "OK";
  }
  async get(key) {
    const item = this.shared.values.get(key);
    if (!item) return null;
    if (item.expiresAt && item.expiresAt <= Date.now()) {
      this.shared.values.delete(key);
      return null;
    }
    return item.value;
  }
  async del(key) {
    return this.shared.values.delete(key) ? 1 : 0;
  }
  async sendCommand(args) {
    if (args[0] !== "UNLINK") throw new Error("unsupported command");
    let removed = 0;
    for (const key of args.slice(1)) removed += this.shared.values.delete(key) ? 1 : 0;
    return removed;
  }
  async *scanIterator({ MATCH }) {
    const prefix = MATCH.slice(0, -1);
    const matches = [...this.shared.values.keys()].filter(key => key.startsWith(prefix));
    if (matches.length) yield matches;
  }
}

function fakeFactory() {
  const shared = { values: new Map(), subscribers: new Set() };
  return {
    shared,
    createClient: () => new FakeRedis(shared)
  };
}

test("Redis cache driver shares values and publishes cross-instance invalidation", async () => {
  const fake = fakeFactory();
  const env = {
    CACHE_DRIVER: "redis",
    REDIS_URL: "redis://test:6379",
    REDIS_PREFIX: "unit"
  };
  const firstEvents = [];
  const secondEvents = [];
  const first = createRedisDriver({
    env,
    instanceId: "first",
    createClient: fake.createClient
  });
  const second = createRedisDriver({
    env,
    instanceId: "second",
    createClient: fake.createClient
  });

  await first.init({ onInvalidate: message => firstEvents.push(message) });
  await second.init({ onInvalidate: message => secondEvents.push(message) });

  const id = new ObjectId();
  first.set("users", "u1", { _id: id, name: "Redis" }, 5000);
  await first.flush();

  const remote = await second.get("users", "u1");
  assert.equal(remote.found, true);
  assert.equal(String(remote.value._id), String(id));
  assert.equal(remote.value.name, "Redis");
  assert.ok(remote.ttlMs > 0);
  assert.equal(firstEvents.length, 0);
  assert.equal(secondEvents.length, 1);
  assert.equal(secondEvents[0].op, "key");

  first.clear("users");
  await first.flush();
  assert.equal((await second.get("users", "u1")).found, false);
  assert.equal(secondEvents.at(-1).op, "namespace");

  const state = first.stats();
  assert.equal(state.connected, true);
  assert.equal(state.writes, 1);
  assert.equal(state.clears, 1);

  await first.stop();
  await second.stop();
});

test("Redis cache driver stays disabled in memory mode without creating clients", async () => {
  let created = 0;
  const driver = createRedisDriver({
    env: { CACHE_DRIVER: "memory" },
    createClient: () => {
      created += 1;
      throw new Error("should not create client");
    }
  });
  await driver.init();
  assert.equal(created, 0);
  assert.equal(driver.stats().status, "disabled");
  assert.equal(driver.stats().driver, "memory");
  await driver.stop();
});

test("Redis startup fails open after a bounded connection attempt", async () => {
  let destroyed = false;
  const driver = createRedisDriver({
    env: {
      CACHE_DRIVER: "redis",
      REDIS_URL: "redis://unavailable:6379"
    },
    connectTimeoutMs: 20,
    createClient: () => ({
      isReady: false,
      on() {
        return this;
      },
      connect() {
        return new Promise(() => {});
      },
      destroy() {
        destroyed = true;
      }
    })
  });

  const started = Date.now();
  const state = await driver.init();
  assert.ok(Date.now() - started < 500);
  assert.equal(state.connected, false);
  assert.equal(state.status, "degraded");
  assert.equal(state.lastError.code, "REDIS_CONNECT_TIMEOUT");
  assert.equal(destroyed, true);
  await driver.stop();
});

test("cache Redis deadline rejects a half-open GET, destroys both links and bounds flush/stop", async () => {
  const fake = fakeFactory();
  const clients = [];
  let finish;
  const driver = createRedisDriver({
    env: { CACHE_DRIVER: "redis", REDIS_URL: "redis://test", CACHE_DISTRIBUTED_SINGLEFLIGHT: "true" },
    commandTimeoutMs: 100,
    createClient: () => {
      const client = fake.createClient();
      const duplicate = client.duplicate.bind(client);
      client.duplicate = () => {
        const sub = duplicate();
        clients.push(sub);
        return sub;
      };
      client.get = () =>
        new Promise(resolve => {
          finish = resolve;
        });
      clients.push(client);
      return client;
    }
  });
  try {
    await driver.init();
    const start = Date.now();
    assert.deepEqual(await driver.get("deadline", "key"), { found: false });
    assert.ok(Date.now() - start < 900, "GET must not wait for TCP keepalive");
    assert.equal(driver.ready(), false);
    assert.equal(driver.stats().timeouts, 1);
    assert.equal(driver.stats().lastError.code, "CACHE_REDIS_TIMEOUT");
    assert.ok(clients.every(client => !client.isReady));
    finish(JSON.stringify({ value: "late", expiresAt: Date.now() + 5000 }));
    assert.equal(driver.stats().hits, 0, "late replies cannot turn into a cache hit");
    await driver.flush();
  } finally {
    await driver.stop();
  }
});
