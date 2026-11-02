"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto"),
  mongoose = require("mongoose"),
  probe = require("../../services/vpsSharedProbe");
const main = process.env.VPS_PROBE_MONGO_MAIN,
  other = process.env.VPS_PROBE_MONGO_OTHER,
  redisUrl = process.env.VPS_PROBE_REDIS,
  enabled = Boolean(main && other && redisUrl);
for (const uri of [main, other].filter(Boolean))
  if (!/^mongodb:\/\/127\.0\.0\.1:(?:47017|27017|27018)\/vps_fleet_identity_test(?:\?|$)/.test(uri))
    throw new Error("dedicated_probe_database_required");
const options = {
  mongoUri: main,
  redisUrl,
  prefix: "vps_fleet_identity_test",
  jwtSecret: "probe-fixture-secret",
  encryptionKey: "a".repeat(64)
};
test.after(async () => {
  if (!enabled) return;
  for (const uri of [main, other]) {
    const connection = await mongoose.createConnection(uri).asPromise();
    try {
      assert.equal(connection.name, "vps_fleet_identity_test");
      await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  }
});
test("shared identity protocol refuses malformed scratch identifiers before opening connections", async () => {
  for (const input of [
    { action: "clear", operation: "../data" },
    { action: "shell", operation: "a".repeat(24) },
    { action: "create", operation: "a".repeat(24), nonce: "bad" }
  ])
    await assert.rejects(probe.run(input), { code: "invalid_probe" });
});
test(
  "two-way Mongo/Redis proof detects separate stores even when their database names and addon sets agree",
  { skip: !enabled, timeout: 60000 },
  async () => {
    const operation = crypto.randomBytes(12).toString("hex"),
      nonce = crypto.randomBytes(32).toString("hex"),
      echo = crypto.randomBytes(32).toString("hex"),
      input = { operation, nonce, echo };
    try {
      const primary = await probe.run({ ...input, action: "create" }, options);
      await assert.rejects(probe.run({ ...input, action: "verify" }, { ...options, mongoUri: other }), {
        code: "shared_mongodb_identity_mismatch"
      });
      const alternate = new URL(redisUrl);
      alternate.pathname = "/1";
      await assert.rejects(probe.run({ ...input, action: "verify" }, { ...options, redisUrl: alternate.href }), {
        code: "shared_redis_identity_mismatch"
      });
      const peer = await probe.run({ ...input, action: "verify" }, options);
      assert.deepEqual(peer, primary);
      assert.deepEqual(await probe.run({ ...input, action: "confirm" }, options), { verified: true });
      await probe.run({ operation, action: "clear" }, options);
      await assert.rejects(probe.run({ ...input, action: "confirm" }, options), {
        code: "shared_mongodb_identity_mismatch"
      });
    } finally {
      await probe.run({ operation, action: "clear" }, options);
    }
  }
);
