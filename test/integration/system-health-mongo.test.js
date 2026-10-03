const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const auth = require("../../services/auth");
const realtime = require("../../services/realtime");
const health = require("../../services/systemHealth");
const email = require("../../services/email");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);
async function connect(base, token) {
  const ws = new WebSocket(base + "/socket.io/?EIO=4&transport=websocket");
  const events = [],
    acks = new Map();
  let id = 0;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Handshake timeout")), 5000);
    ws.addEventListener("error", reject, { once: true });
    ws.addEventListener("message", event => {
      const packet = String(event.data);
      if (packet.startsWith("0")) ws.send("40" + JSON.stringify({ token }));
      else if (packet.startsWith("40")) {
        clearTimeout(timeout);
        resolve();
      } else if (packet.startsWith("42")) events.push(JSON.parse(packet.slice(2)));
      else if (packet.startsWith("43")) {
        const match = packet.match(/^43(\d+)(\[.*\])$/);
        if (match) acks.get(Number(match[1]))?.(JSON.parse(match[2])[0]);
      } else if (packet === "2") ws.send("3");
    });
  });
  return {
    ws,
    events,
    watch: enabled =>
      new Promise((resolve, reject) => {
        const number = ++id,
          timeout = setTimeout(() => reject(new Error("Watch timeout")), 10000);
        acks.set(number, data => {
          clearTimeout(timeout);
          acks.delete(number);
          resolve(data);
        });
        ws.send("42" + number + JSON.stringify(["system:health-watch", enabled]));
      }),
    unwatch: () => ws.send('42["system:health-watch",false]')
  };
}
test(
  "health center enforces admin HTTP/socket access, private SMTP checks and unsubscribe",
  {
    skip: !isolated && "requires disposable app_ci MongoDB"
  },
  async t => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_system_health"));
    const server = require("node:http").createServer(createApp()),
      clients = [];
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({ setup_completed: true, analytics_enabled: false });
      const tokens = [];
      for (const [index, role] of ["admin", "moderator", "user"].entries()) {
        const person = await User.create({
          name: role,
          username: "health" + index,
          email: "health" + index + "@example.invalid",
          passwordHash: "unused",
          role
        });
        tokens.push((await auth.createSession(person, { ip: "127.0.0.1", get: () => "test" })).token);
      }
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      realtime.init(server);
      const base = "http://127.0.0.1:" + server.address().port;
      const request = async (path, token, options = {}) =>
        fetch(base + path, {
          ...options,
          headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...options.headers }
        });
      assert.equal((await request("/api/admin/system/health")).status, 401);
      for (const token of tokens.slice(1)) {
        assert.equal((await request("/api/admin/system/health", token)).status, 403);
        assert.equal((await request("/api/admin/system/health/smtp", token, { method: "POST" })).status, 403);
      }
      const initial = await (await request("/api/admin/system/health", tokens[0])).json();
      assert.equal(initial.data.mongodb.status, "up");
      assert.equal(initial.data.socket.status, "up");
      assert.ok(initial.data.disk.totalBytes > 0);
      assert.ok(initial.data.runtime.version);
      assert.equal(initial.data.smtp.status, "not_configured");
      const publicHealth = await (await request("/api/system/ready")).json();
      assert.equal(publicHealth.disk, undefined);
      for (const token of [...tokens, undefined]) clients.push(await connect(base.replace("http:", "ws:"), token));
      assert.equal((await clients[0].watch(true)).mongodb.status, "up");
      for (const client of clients.slice(1)) assert.equal((await client.watch(true)).error, "forbidden");
      await health.refresh();
      const deadline = Date.now() + 3000;
      while (!clients[0].events.some(([event]) => event === "system:health") && Date.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 20));
      assert.ok(clients[0].events.some(([event]) => event === "system:health"));
      for (const client of clients.slice(1))
        assert.equal(client.events.filter(([event]) => event === "system:health").length, 0);
      let verifies = 0;
      t.mock.method(email, "smtpSettings", () => ({
        host: "private-smtp-host",
        from: "sender@example.invalid",
        username: "private-user",
        password: "private-password"
      }));
      t.mock.method(email, "verify", async () => {
        verifies++;
        return true;
      });
      const smtp = await (await request("/api/admin/system/health/smtp", tokens[0], { method: "POST" })).json();
      assert.equal(smtp.data.smtp.status, "up");
      assert.equal(verifies, 1);
      assert.doesNotMatch(JSON.stringify(smtp), /private-smtp-host|private-user|private-password/);
      clients[0].unwatch();
      await new Promise(resolve => setTimeout(resolve, 50));
      const before = clients[0].events.filter(([event]) => event === "system:health").length;
      await health.refresh();
      await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(clients[0].events.filter(([event]) => event === "system:health").length, before);
      assert.equal((await clients[0].watch(true)).smtp.status, "up");
    } finally {
      for (const client of clients) client.ws.close();
      realtime.close();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
