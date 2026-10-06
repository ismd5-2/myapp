const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createRealtimeCluster } = require("../../services/realtimeCluster");

const redisUrl = String(process.env.REDIS_URL || "");
const enabled = /^redis:\/\//.test(redisUrl);

async function waitFor(check, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for distributed realtime message");
}

test(
  "two Node realtime instances share room, permission, session, presence events and rate limits through Redis",
  { skip: !enabled && "requires Redis" },
  async () => {
    const prefix = "ci-" + crypto.randomUUID();
    const env = {
      REALTIME_DRIVER: "redis",
      REDIS_URL: redisUrl,
      REDIS_PREFIX: prefix
    };
    const firstEvents = [];
    const secondEvents = [];
    const first = createRealtimeCluster({ env, instanceId: "node-a" });
    const second = createRealtimeCluster({ env, instanceId: "node-b" });

    try {
      assert.equal((await first.init({ onMessage: message => firstEvents.push(message) })).status, "up");
      assert.equal((await second.init({ onMessage: message => secondEvents.push(message) })).status, "up");

      for (const [type, payload] of [
        ["emit-room", { channel: "private-user-u1", event: "mail:changed", data: { id: 1 } }],
        ["emit-permission", { grant: "users.read", event: "admin:user-presence", data: { userId: "u1" } }],
        ["invalidate-session", { userId: "u1", sessionId: "s1" }],
        ["user-presence-touch", { data: { userId: "u1", socketId: "socket-a", path: "/profile", seenAt: Date.now() } }]
      ]) {
        await first.publish(type, payload);
      }

      await waitFor(() => secondEvents.length === 4);
      assert.deepEqual(
        secondEvents.map(item => item.type),
        ["emit-room", "emit-permission", "invalidate-session", "user-presence-touch"]
      );
      assert.equal(firstEvents.length, 0, "publisher must not replay its own event");

      await second.publish("invalidate-user", { userId: "u1" });
      await waitFor(() => firstEvents.length === 1);
      assert.equal(firstEvents[0].type, "invalidate-user");

      const now = Date.now();
      const hits = [
        await first.hitRateLimit("auth:203.0.113.10", 60_000, now),
        await second.hitRateLimit("auth:203.0.113.10", 60_000, now),
        await first.hitRateLimit("auth:203.0.113.10", 60_000, now)
      ];
      assert.deepEqual(
        hits.map(item => item.count),
        [1, 2, 3]
      );
      assert.equal(new Set(hits.map(item => item.resetAt)).size, 1);
    } finally {
      await Promise.all([first.stop(), second.stop()]);
    }
  }
);
