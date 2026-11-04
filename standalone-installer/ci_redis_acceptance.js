"use strict";

// Run only inside the disposable Actions app container. Never print Redis URLs,
// credentials, raw server errors or ACL contents.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createClient } = require("redis");
const { createRealtimeCluster } = require("../services/realtimeCluster");

let stage = "guards";
async function run() {
  assert.equal(process.env.QUANGIT_DISPOSABLE_CI, "true");
  assert.match(process.env.CI_SOURCE_SHA || "", /^[a-f0-9]{40}$/);
  assert.equal(process.env.RELEASE_SHA, process.env.CI_SOURCE_SHA);
  assert.equal(new URL(process.env.REDIS_URL).hostname, "redis");
  assert.equal(process.env.REDIS_PREFIX, "quangit-standalone");
  const control = createClient({
    url: process.env.REDIS_URL,
    disableOfflineQueue: true,
    socket: { connectTimeout: 3000, reconnectStrategy: false }
  });
  control.on("error", () => {});
  const first = createRealtimeCluster();
  const second = createRealtimeCluster();
  const legacyUser = "ci-legacy-" + crypto.randomUUID();
  const channel = "quangit-standalone:realtime:cluster";
  let legacyCreated = false;
  try {
    stage = "connect";
    await control.connect();
    stage = "legacy-policy";
    const hash = crypto.createHash("sha256").update(crypto.randomBytes(32)).digest("hex");
    await control.sendCommand([
      "ACL",
      "SETUSER",
      legacyUser,
      "reset",
      "on",
      "#" + hash,
      "~*",
      "resetchannels",
      "+@all"
    ]);
    legacyCreated = true;
    // Reproduce the original generated policy: key access and PING succeed,
    // but Redis 7+ requires a separate channel grant for SUBSCRIBE/PUBLISH.
    assert.equal(await control.sendCommand(["ACL", "DRYRUN", legacyUser, "PING"]), "OK");
    // ACL DRYRUN denial is a bulk string, not a Redis error reply.
    assert.match(
      await control.sendCommand(["ACL", "DRYRUN", legacyUser, "SUBSCRIBE", channel]),
      /channel|permission|NOPERM/i
    );
    console.log("REDIS_LEGACY_ACL_CHANNEL_DENIAL_REPRODUCED");
    stage = "current-policy";
    assert.equal(await control.sendCommand(["ACL", "DRYRUN", "quangit", "SUBSCRIBE", channel]), "OK");
    assert.equal(await control.sendCommand(["ACL", "DRYRUN", "quangit", "PUBLISH", channel, "probe"]), "OK");
    assert.match(
      await control.sendCommand(["ACL", "DRYRUN", "quangit", "SUBSCRIBE", "unrelated-ci-channel"]),
      /channel|permission|NOPERM/i
    );

    stage = "pubsub";
    const marker = crypto.randomUUID();
    let selfEvents = 0;
    let peerEvents = 0;
    await first.init({
      onMessage: event => {
        if (event.payload?.marker === marker) selfEvents++;
      }
    });
    await second.init({
      onMessage: event => {
        if (event.payload?.marker === marker) peerEvents++;
      }
    });
    assert.equal(first.stats().status, "up");
    assert.equal(second.stats().status, "up");
    assert.equal(await first.publish("standalone-ci-probe", { marker }), true);
    const deadline = Date.now() + 3000;
    while (peerEvents === 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(peerEvents, 1);
    assert.equal(selfEvents, 0);
    stage = "rate-limit";
    const key = "ci:" + marker;
    const now = Date.now();
    const one = await first.hitRateLimit(key, 5000, now);
    const two = await second.hitRateLimit(key, 5000, now);
    assert.equal(one?.count, 1);
    assert.equal(two?.count, 2);
    assert.equal(one.resetAt, two.resetAt);
    console.log("QUANGIT_REDIS_PUBSUB_RATE_LIMIT_PASS");
  } finally {
    await Promise.allSettled([first.stop(), second.stop()]);
    if (legacyCreated) await control.sendCommand(["ACL", "DELUSER", legacyUser]);
    control.destroy();
  }
}

const timeout = setTimeout(() => {
  console.error("CI_REDIS_RUNTIME_TIMEOUT");
  process.exit(1);
}, 20000);
run()
  .catch(() => {
    console.error("CI_REDIS_RUNTIME_FAILED_STAGE=" + stage);
    process.exitCode = 1;
  })
  .finally(() => clearTimeout(timeout));
