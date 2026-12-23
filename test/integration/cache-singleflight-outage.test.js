const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createClient } = require("redis");
const cache = require("../../services/cache");

const url = process.env.CC2_REDIS_URL;
const container = process.env.CC2_REDIS_CONTAINER;
test(
  "real Redis disconnect/restart falls back to L1 without an unsafe L2 write",
  {
    skip: !url || !container,
    timeout: 30000
  },
  async t => {
    assert.match(container, /^cc2-review-[a-z0-9-]+$/);
    cache.configure("outage", { ttlMs: 30000, maxEntries: 20 });
    await cache.init();
    let restarted = true;
    try {
      assert.equal(cache.stats().distributed.connected, true);
      restarted = false;
      execFileSync("docker", ["stop", container], { timeout: 12000 });
      await t.waitFor(
        () => assert.equal(cache.stats().distributed.connected, false, "Redis still connected after stop"),
        {
          interval: 20,
          timeout: 3000
        }
      );
      const result = await cache.remember("outage", "key", async () => "local-value", { distributed: true });
      assert.equal(result, "local-value");
      assert.equal(cache.peek("outage", "key"), "local-value");
      execFileSync("docker", ["start", container], { timeout: 12000 });
      restarted = true;
      // Docker can publish the port before Redis is accepting commands.
      const redis = createClient({
        url,
        disableOfflineQueue: true,
        socket: { connectTimeout: 1000, reconnectStrategy: retries => (retries < 5 ? 100 : false) }
      });
      redis.on("error", error => t.diagnostic("Redis restart probe: " + error.message));
      try {
        await redis.connect();
        const prefix = process.env.REDIS_PREFIX || "app";
        assert.equal(await redis.exists(prefix + ":cache:outage:a2V5"), 0);
      } finally {
        if (redis.isOpen) redis.destroy();
      }
    } finally {
      try {
        if (!restarted) execFileSync("docker", ["start", container], { timeout: 12000 });
      } finally {
        await cache.stop();
      }
    }
  }
);
