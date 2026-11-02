"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const crypto = require("node:crypto");
const { createClient } = require("redis");
const inspector = require("../../services/redisInspector");

test(
  "Redis Inspector: ACL denial, stalled connection deadline, recovery and slowlog redaction",
  { skip: !process.env.REDIS_URL, timeout: 20000 },
  async () => {
    const url = process.env.REDIS_URL;
    assert.match(url, /^redis:\/\/127\.0\.0\.1:6379(?:\/\d+)?$/);
    const id = "ad_inspector_" + crypto.randomBytes(6).toString("hex");
    const client = createClient({ url });
    client.on("error", () => {});
    await client.connect();
    const sockets = new Set();
    const stalled = net.createServer(socket => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.resume();
    });
    let slowlogThreshold;
    try {
      await client.sendCommand(["ACL", "SETUSER", id, "on", ">fixture-only-password", "~" + id + "*", "+ping"]);
      inspector.stop();
      process.env.REDIS_URL = "redis://" + id + ":fixture-only-password@127.0.0.1:6379";
      assert.equal((await inspector.server()).state, "permission_denied");
      await new Promise(resolve => stalled.listen(0, "127.0.0.1", resolve));
      inspector.stop();
      process.env.REDIS_URL = "redis://127.0.0.1:" + stalled.address().port;
      const start = Date.now();
      assert.equal((await inspector.server()).state, "unavailable");
      assert.ok(Date.now() - start < 4500, "a half-open connection must finish within the connection deadline");
      inspector.stop();
      process.env.REDIS_URL = url;
      assert.equal((await inspector.server()).state, "available", "a later connection recovers");
      slowlogThreshold = (await client.sendCommand(["CONFIG", "GET", "slowlog-log-slower-than"]))[1];
      await client.sendCommand(["CONFIG", "SET", "slowlog-log-slower-than", "0"]);
      await client.set(id + "_key", "never-emit-this-secret-" + id);
      const result = await inspector.server();
      assert.equal(result.slowlog.state, "available");
      assert.ok(result.slowlog.items.length);
      assert.doesNotMatch(JSON.stringify(result.slowlog), /never-emit-this-secret|fixture-only-password/);
      for (const row of result.slowlog.items)
        assert.deepEqual(Object.keys(row).sort(), ["argumentCount", "command", "durationUs", "id", "timestamp"]);
    } finally {
      inspector.stop();
      process.env.REDIS_URL = url;
      if (slowlogThreshold !== undefined)
        await client.sendCommand(["CONFIG", "SET", "slowlog-log-slower-than", String(slowlogThreshold)]);
      await client.del(id + "_key");
      await client.sendCommand(["ACL", "DELUSER", id]);
      client.destroy();
      for (const socket of sockets) socket.destroy();
      if (stalled.listening) await new Promise(resolve => stalled.close(resolve));
    }
  }
);
