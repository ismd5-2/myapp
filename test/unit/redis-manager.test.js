"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const policy = require("../../services/redisManager/policy");
const read = require("../../services/redisManager/read");
const manager = require("../../services/redisManager");
const inspector = require("../../services/redisInspector");
const req = { user: { role: "user", permissions: { admin: ["redis.read", "redis.console"] } } };

test("redis manager scopes secret, cache, counters and lock keys by policy", () => {
  const prefix = policy.prefix();
  for (const name of [
    "auth:jwt",
    "other:session:x",
    prefix + ":shared:{a}:b",
    prefix + ":cache-lock:x",
    prefix + ":cache-revision:key:x",
    "foo:api_key:abcd",
    "foo:refresh-token"
  ]) {
    assert.throws(() => policy.ordinary(name), { statusCode: 403 });
    assert.equal(read.metadata(req, { id: "main" }, { key: name }).key, null);
  }
  assert.equal(policy.classify(prefix + ":cache:users:NDI").id, "42");
  assert.equal(policy.classify(prefix + ":ratelimit:dGVzdA:1").kind, "limit");
  assert.equal(policy.ordinary("demo:webhook:retry"), "demo:webhook:retry");
  assert.throws(() => manager.profiles({ user: { role: "user" } }), { statusCode: 403 });
  assert.throws(() => policy.connection(req, "__proto__"));
  assert.deepEqual(inspector.serverWindow(null, {}).state, "insufficient_data");
});
test("redis manager rejects malformed TTL, duplicate names, non-finite scores, binary and oversized writes", () => {
  for (const ttl of [0, "1e4", {}, [], { at: 1 }, { ms: 0 }, { ms: Infinity }, { ms: 1.5 }])
    assert.throws(() => policy.ttl(ttl));
  for (const pair of [
    ["list", []],
    [
      "hash",
      [
        ["a", "1"],
        ["a", "2"]
      ]
    ],
    ["set", ["dup", "dup"]],
    ["zset", [["a", Infinity]]],
    ["string", "x".repeat(66000)],
    ["string", {}],
    ["stream", ""]
  ])
    assert.throws(() => policy.validateValue(...pair));
  assert.deepEqual(policy.ttl({ ms: 60000 }), { ms: 60000 });
  assert.deepEqual(policy.validateValue("list", ["", "a", "a"]), ["", "a", "a"]);
});
test("console denies scripts, reads of protected keys, global and chained commands before sending", async () => {
  for (const line of [
    "FLUSHALL",
    "FLUSHDB",
    "CONFIG GET *",
    "GET demo",
    "TYPE token:secret",
    "EVAL 1 0",
    "PING\r\nDEL x",
    "KEYS *",
    "MONITOR",
    "DEBUG HELP"
  ]) {
    await assert.rejects(
      read.consoleRead(req, { id: "main" }, () => assert.fail(), { line }),
      { statusCode: 400 }
    );
  }
});
