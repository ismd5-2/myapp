const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRealtimeCluster } = require("../../services/realtimeCluster");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

class FakeRedis {
  constructor(shared) {
    this.shared = shared;
    this.isReady = false;
    this.subscription = null;
  }

  on() {
    return this;
  }

  async connect() {
    this.isReady = true;
  }

  async ping() {
    return "PONG";
  }

  duplicate() {
    return new FakeRedis(this.shared);
  }

  async subscribe(channel, listener) {
    this.subscription = { channel, listener };
    this.shared.subscribers.add(this);
  }

  async unsubscribe() {
    this.shared.subscribers.delete(this);
    this.subscription = null;
  }

  destroy() {
    this.shared.subscribers.delete(this);
    this.isReady = false;
  }

  async publish(channel, raw) {
    for (const item of this.shared.subscribers) {
      if (item.subscription?.channel === channel) item.subscription.listener(raw);
    }
    return this.shared.subscribers.size;
  }

  async sendCommand(args) {
    if (args[0] !== "EVAL") throw new Error("unsupported command");
    const key = args[3];
    const ttl = Number(args[4]) || 1;
    const now = Date.now();
    const current = this.shared.rateLimits.get(key);
    const count = current && current.expiresAt > now ? current.count + 1 : 1;
    this.shared.rateLimits.set(key, { count, expiresAt: now + ttl });
    return count;
  }
}

function fakeFactory() {
  const shared = { subscribers: new Set(), rateLimits: new Map() };
  return {
    shared,
    createClient: () => new FakeRedis(shared)
  };
}

test("two realtime cluster instances deliver each event once and ignore their own publication", async () => {
  const fake = fakeFactory();
  const env = {
    REALTIME_DRIVER: "redis",
    REDIS_URL: "redis://unit",
    REDIS_PREFIX: "cluster-unit"
  };
  const firstEvents = [];
  const secondEvents = [];
  const first = createRealtimeCluster({
    env,
    instanceId: "node-a",
    createClient: fake.createClient
  });
  const second = createRealtimeCluster({
    env,
    instanceId: "node-b",
    createClient: fake.createClient
  });

  await first.init({ onMessage: event => firstEvents.push(event) });
  await second.init({ onMessage: event => secondEvents.push(event) });

  await first.publish("emit-user", { userId: "u1", event: "account:activity", data: { id: 1 } });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(firstEvents.length, 0);
  assert.equal(secondEvents.length, 1);
  assert.equal(secondEvents[0].type, "emit-user");
  assert.deepEqual(secondEvents[0].payload.data, { id: 1 });

  await second.publish("invalidate-session", { userId: "u1", sessionId: "s1" });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(firstEvents.length, 1);
  assert.equal(firstEvents[0].type, "invalidate-session");

  await first.stop();
  await second.stop();
});

test("Redis rate-limit counter is shared by two cluster instances", async () => {
  const fake = fakeFactory();
  const env = {
    REALTIME_DRIVER: "redis",
    REDIS_URL: "redis://unit",
    REDIS_PREFIX: "ratelimit-unit"
  };
  const first = createRealtimeCluster({ env, instanceId: "node-a", createClient: fake.createClient });
  const second = createRealtimeCluster({ env, instanceId: "node-b", createClient: fake.createClient });
  await first.init();
  await second.init();

  const now = Date.now();
  const a = await first.hitRateLimit("auth:127.0.0.1", 60_000, now);
  const b = await second.hitRateLimit("auth:127.0.0.1", 60_000, now);
  const c = await first.hitRateLimit("auth:127.0.0.1", 60_000, now);

  assert.equal(a.count, 1);
  assert.equal(b.count, 2);
  assert.equal(c.count, 3);
  assert.equal(a.resetAt, b.resetAt);
  assert.equal(first.stats().rateLimitHits, 2);
  assert.equal(second.stats().rateLimitHits, 1);

  await first.stop();
  await second.stop();
});

test("production wiring uses Redis cluster semantics without bypassing the realtime facade", () => {
  const compose = read("docker-compose.yml");
  const env = read(".env.example");
  const realtime = read("services/realtime.js");
  const limiter = read("middleware/rateLimit.js");

  assert.match(compose, /RATE_LIMIT_STORE: \$\{RATE_LIMIT_STORE:-redis\}/);
  assert.match(compose, /REALTIME_DRIVER: \$\{REALTIME_DRIVER:-redis\}/);
  assert.match(env, /^RATE_LIMIT_STORE=redis$/m);
  assert.match(env, /^REALTIME_DRIVER=redis$/m);
  for (const type of [
    "emit-room",
    "emit-permission",
    "emit-user",
    "emit-roles",
    "invalidate-user",
    "invalidate-session",
    "user-presence-touch",
    "visitor-presence-touch",
    "presence-sync-request"
  ])
    assert.ok(realtime.includes(`"${type}"`), `missing cluster message ${type}`);
  assert.match(limiter, /store === "redis" \? hitRedis : hitMongo/);

  for (const directory of ["routers", "middleware"]) {
    for (const name of fs.readdirSync(path.join(root, directory)).filter(name => name.endsWith(".js"))) {
      const source = read(directory + "/" + name);
      assert.doesNotMatch(source, /require\(["']socket\.io["']\)/, directory + "/" + name);
    }
  }
});

test("realtime cluster fails open to memory-compatible behavior when Redis is unavailable", async () => {
  let destroyed = false;
  const cluster = createRealtimeCluster({
    env: {
      REALTIME_DRIVER: "redis",
      REDIS_URL: "redis://unavailable"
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

  const state = await cluster.init();
  assert.equal(state.status, "degraded");
  assert.equal(state.connected, false);
  assert.equal(state.lastError.code, "REDIS_CONNECT_TIMEOUT");
  assert.equal(await cluster.hitRateLimit("x", 1000), null);
  assert.equal(await cluster.publish("emit-user", {}), false);
  assert.equal(destroyed, true);
  await cluster.stop();
});
