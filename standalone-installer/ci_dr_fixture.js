"use strict";

// Synthetic data only. This helper is invoked by ci_backup_acceptance.py in a
// network scoped to one newly created CI project. Never print data or errors.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { MongoClient } = require("mongoose").mongo;
const { EJSON, Binary, Long, Decimal128 } = require("bson");
const { createClient, RESP_TYPES } = require("redis");

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, canonical(value[key])])
    );
  }
  return value;
}
function digest(value) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
const encoded = value => Buffer.from(value).toString("base64");
const sorted = values => values.sort(Buffer.compare);

async function fingerprint(db, redis) {
  const collections = {};
  for (const { name } of (await db.listCollections().toArray()).sort((a, b) => a.name.localeCompare(b.name))) {
    assert(!name.startsWith("system."));
    const collection = db.collection(name);
    // EJSON preserves BSON number, binary and date types; sort encoded records
    // rather than depending on insertion order or server collation.
    const rows = (await collection.find().toArray())
      .map(row => JSON.stringify(canonical(EJSON.serialize(row, { relaxed: false }))))
      .sort();
    const indexes = (await collection.listIndexes().toArray())
      .map(index => ({ ...index, key: Object.entries(index.key) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    collections[name] = { count: rows.length, sha256: digest(rows), indexes: digest(indexes) };
  }
  const keys = sorted(await redis.sendCommand(["KEYS", "*"]));
  const records = [];
  for (const key of keys) {
    assert.equal(await redis.sendCommand(["PTTL", key]), -1, "fixture must be quiesced and nonexpiring");
    const type = String(await redis.sendCommand(["TYPE", key]));
    let values;
    if (type === "string") values = [await redis.sendCommand(["GET", key])];
    else if (type === "list") values = await redis.sendCommand(["LRANGE", key, "0", "-1"]);
    else if (type === "set") values = sorted(await redis.sendCommand(["SMEMBERS", key]));
    else if (type === "zset") values = await redis.sendCommand(["ZRANGE", key, "0", "-1", "WITHSCORES"]);
    else if (type === "hash") {
      const flat = await redis.sendCommand(["HGETALL", key]);
      const pairs = [];
      for (let i = 0; i < flat.length; i += 2) pairs.push([flat[i], flat[i + 1]]);
      values = pairs.sort((a, b) => Buffer.compare(a[0], b[0])).flat();
    } else throw new Error("unsupported fixture type");
    records.push([encoded(key), type, values.map(encoded)]);
  }
  return { mongo: { collections, sha256: digest(collections) }, redis: { keys: keys.length, sha256: digest(records) } };
}

async function main() {
  assert.equal(process.env.QUANGIT_DISPOSABLE_CI, "true");
  assert.match(process.env.CI_SOURCE_SHA || "", /^[a-f0-9]{40}$/);
  assert.equal(process.env.RELEASE_SHA, process.env.CI_SOURCE_SHA);
  assert.equal(new URL(process.env.MONGO_URI).hostname, "mongodb");
  assert.equal(new URL(process.env.REDIS_URL).hostname, "redis");
  const action = process.argv[2];
  assert(["empty", "seed", "snapshot", "mutate"].includes(action));
  const mongo = new MongoClient(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000, promoteLongs: false });
  const redis = createClient({
    url: process.env.REDIS_URL,
    socket: { reconnectStrategy: false, connectTimeout: 5000 }
  }).withTypeMapping({ [RESP_TYPES.BLOB_STRING]: Buffer });
  redis.on("error", () => {});
  try {
    await mongo.connect();
    await redis.connect();
    const db = mongo.db("quangit");
    if (action === "empty" || action === "seed") {
      assert.equal((await db.listCollections().toArray()).length, 0);
      assert.equal(await redis.dbSize(), 0);
    }
    if (action === "seed") {
      await db.collection("qit_dr_sentinel").insertOne({ _id: "sentinel", sha: process.env.CI_SOURCE_SHA });
      await db.collection("records").insertMany([
        { _id: "one", value: Long.fromString("9223372036854775806"), amount: Decimal128.fromString("123.45") },
        {
          _id: "two",
          bytes: new Binary(Buffer.from([0, 255, 10])),
          at: new Date("2026-11-04T00:00:00Z"),
          nested: { b: 2, a: 1 }
        }
      ]);
      await db.collection("records").createIndex({ amount: 1 }, { name: "amount_sparse", sparse: true });
      await db.collection("records").createIndex({ bytes: -1, amount: 1 }, { name: "ordered_compound" });
      await redis.sendCommand(["SET", "ci:sentinel", process.env.CI_SOURCE_SHA]);
      await redis.sendCommand(["SET", Buffer.from([0, 255]), Buffer.from([255, 0, 10])]);
      await redis.sendCommand(["HSET", "ci:hash", "b", "two", "a", Buffer.from([0, 255])]);
      await redis.sendCommand(["RPUSH", "ci:list", "first", "second"]);
      await redis.sendCommand(["SADD", "ci:set", "z", "a"]);
      await redis.sendCommand(["ZADD", "ci:zset", "1.25", "a", "-2", "b"]);
    }
    if (action === "mutate") {
      await db.collection("records").updateOne({ _id: "one" }, { $set: { changed: true } });
      await redis.sendCommand(["SET", "ci:sentinel", "changed"]);
    }
    process.stdout.write(JSON.stringify(await fingerprint(db, redis)) + "\n");
  } finally {
    await mongo.close();
    redis.destroy();
  }
}

if (require.main === module) {
  main().catch(() => {
    console.error("CI_DR_FIXTURE_FAILED");
    process.exitCode = 1;
  });
}
module.exports = { canonical, digest };
