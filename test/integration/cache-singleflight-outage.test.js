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
  async () => {
    assert.match(container, /^cc2-review-[a-z0-9-]+$/);
    cache.configure("outage", { ttlMs: 30000, maxEntries: 20 });
    await cache.init();
    assert.equal(cache.stats().distributed.connected, true);
    let restarted = false;
    try {
      execFileSync("docker", ["stop", container], { timeout: 12000 });
      await new Promise(resolve => setTimeout(resolve, 400));
      assert.equal(cache.stats().distributed.connected, false);
      const result = await cache.remember("outage", "key", async () => "local-value", { distributed: true });
      assert.equal(result, "local-value");
      assert.equal(cache.peek("outage", "key"), "local-value");
      execFileSync("docker", ["start", container], { timeout: 12000 });
      restarted = true;
      const redis = createClient({ url, socket: { connectTimeout: 2500 } });
      try {
        await redis.connect();
        const prefix = process.env.REDIS_PREFIX || "app";
        assert.equal(await redis.exists(prefix + ":cache:outage:a2V5"), 0);
      } finally {
        await redis.quit();
      }
    } finally {
      if (!restarted) execFileSync("docker", ["start", container], { timeout: 12000 });
      await cache.stop();
    }
  }
);
