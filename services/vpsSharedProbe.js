"use strict";
const mongoose = require("mongoose"),
  { createClient } = require("redis"),
  crypto = require("node:crypto");
const fail = code => Object.assign(new Error(code), { code });
async function run(input, options = {}) {
  if (
    !/^[a-f0-9]{24}$/.test(input?.operation || "") ||
    !["create", "verify", "confirm", "clear"].includes(input?.action)
  )
    throw fail("invalid_probe");
  for (const field of input.action === "create"
    ? ["nonce"]
    : ["verify", "confirm"].includes(input.action)
      ? ["nonce", "echo"]
      : [])
    if (!/^[a-f0-9]{64}$/.test(input[field] || "")) throw fail("invalid_probe");
  let connection,
    redis,
    phase = "mongodb";
  try {
    connection = mongoose.createConnection(options.mongoUri || process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 3000,
      socketTimeoutMS: 5000
    });
    await connection.asPromise();
    const probes = connection.db.collection("vps_fleet_probes"),
      key = (options.prefix || process.env.REDIS_PREFIX || "app") + ":fleet:shared-probe:" + input.operation,
      expiresAt = new Date(Date.now() + 300000);
    phase = "redis";
    redis = createClient({
      url: options.redisUrl || process.env.REDIS_URL,
      socket: { connectTimeout: 3000, reconnectStrategy: () => false }
    });
    redis.on("error", () => {});
    await redis.connect();
    phase = "mongodb";
    if (input.action === "create") {
      await probes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      await probes.updateOne(
        { _id: input.operation },
        { $set: { nonce: input.nonce, echo: null, expiresAt } },
        { upsert: true }
      );
      phase = "redis";
      await redis
        .multi()
        .set(key, input.nonce, { PX: 300000 })
        .del(key + ":echo")
        .exec();
    } else if (input.action === "clear") {
      await probes.deleteOne({ _id: input.operation });
      phase = "redis";
      await redis.del([key, key + ":echo"]);
      return { cleared: true };
    } else {
      const proof = await probes.findOne({ _id: input.operation });
      if (proof?.nonce !== input.nonce || !(proof.expiresAt > new Date()))
        throw fail("shared_mongodb_identity_mismatch");
      phase = "redis";
      if ((await redis.get(key)) !== input.nonce) throw fail("shared_redis_identity_mismatch");
      if (input.action === "verify") {
        phase = "mongodb";
        const changed = await probes.updateOne(
          { _id: input.operation, nonce: input.nonce },
          { $set: { echo: input.echo } }
        );
        if (!changed.matchedCount) throw fail("shared_mongodb_identity_mismatch");
        phase = "redis";
        await redis.set(key + ":echo", input.echo, { PX: 300000 });
      } else {
        if (proof.echo !== input.echo) throw fail("shared_mongodb_identity_mismatch");
        if ((await redis.get(key + ":echo")) !== input.echo) throw fail("shared_redis_identity_mismatch");
        return { verified: true };
      }
    }
    phase = "mongodb";
    const addons = await connection.db
      .collection("addons")
      .find({ enabled: true }, { projection: { _id: 1, digest: 1 } })
      .sort({ _id: 1 })
      .toArray();
    return {
      mongodb: "up",
      redis: "up",
      database: connection.name,
      addonDigest: crypto.createHash("sha256").update(JSON.stringify(addons)).digest("hex"),
      credentialFingerprint: crypto
        .createHmac("sha256", options.encryptionKey || process.env.TOTP_ENCRYPTION_KEY)
        .update(options.jwtSecret || process.env.JWT_SECRET)
        .digest("hex")
    };
  } catch (cause) {
    if (/^(invalid_probe|shared_(?:mongodb|redis)_identity_mismatch)$/.test(cause.code || "")) throw cause;
    throw fail("shared_" + phase + "_probe_failed");
  } finally {
    if (redis?.isOpen) redis.destroy();
    await connection?.close().catch(() => {});
  }
}
module.exports = { run };
