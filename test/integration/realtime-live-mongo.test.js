const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const http = require("node:http");
const WebSocket = require("ws");
const realtime = require("../../services/realtime");
const auth = require("../../services/auth");
const User = require("../../models/User");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);

async function connect(base, token) {
  const jar = {};
  if (token) {
    const verified = await auth.verifySession(token);
    if (require("../../services/adminPermissions").any(verified.user))
      await require("../../services/adminDeviceTrust").trust(
        { user: verified.user, authSessionId: verified.sessionId, get: () => "test", ip: "127.0.0.1" },
        {
          cookie: (name, value) => {
            jar[name] = value;
          }
        }
      );
  }
  const ws = new WebSocket(base + "/socket.io/?EIO=4&transport=websocket", {
    headers: {
      cookie: Object.entries(jar)
        .map(([key, value]) => key + "=" + value)
        .join("; ")
    }
  });
  const events = [];
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Socket handshake timed out")), 5000);
    ws.addEventListener("error", reject, { once: true });
    ws.addEventListener("message", event => {
      const packet = String(event.data);
      if (packet.startsWith("0")) ws.send("40" + JSON.stringify({ token }));
      else if (packet.startsWith("40")) {
        clearTimeout(timer);
        resolve();
      } else if (packet.startsWith("42")) events.push(JSON.parse(packet.slice(2)));
      else if (packet === "2") ws.send("3");
    });
  });
  return { ws, events };
}
test(
  "live events isolate webhook owners and restrict order updates to staff",
  {
    skip: !isolated && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_realtime_live"));
    const server = http.createServer();
    const clients = [];
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({ analytics_enabled: false });
      const people = [];
      for (const [index, role] of ["admin", "moderator", "user", "user"].entries()) {
        const user = await User.create({
          name: role,
          username: "live" + index,
          email: "live" + index + "@example.invalid",
          passwordHash: "unused",
          role
        });
        const session = await auth.createSession(user, { ip: "127.0.0.1", get: () => "test" });
        people.push({ user, token: session.token });
      }
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      realtime.init(server);
      const base = "ws://127.0.0.1:" + server.address().port;
      for (const person of people) clients.push(await connect(base, person.token));
      clients.push(await connect(base));
      realtime.emitLocalRoles(["admin", "moderator"], "food-order:changed", { id: "order", status: "new" });
      const service = require("../../examples/addons/_shared/services/network-developer")({
        id: "webhook-tester",
        mongoose,
        model: (name, schema) => mongoose.model("liveWebhook" + name, schema),
        services: { AppError: require("../../services/appError"), realtime }
      });
      const box = await service.createBox(people[2].user._id, { name: "Live webhook", days: 1 });
      await service.captureWebhook(box.slug, {
        method: "POST",
        url: "/",
        query: {},
        headers: {},
        body: { ok: true },
        ip: "127.0.0.1"
      });
      require("../../services/logger").warn("live.socket_log_test");
      const deadline = Date.now() + 5000;
      while (
        Date.now() < deadline &&
        (!clients[0].events.some(([event]) => event === "system:log") ||
          clients[2].events.filter(([event]) => event === "webhook:changed").length < 2)
      )
        await new Promise(resolve => setTimeout(resolve, 20));
      const log = clients[0].events.find(([event]) => event === "system:log")?.[1];
      assert.ok(log?._id);
      assert.ok(await require("../../models/SystemLog").findById(log._id));
      for (const client of clients.slice(1))
        assert.equal(client.events.filter(([event]) => event === "system:log").length, 0);
      for (const client of clients.slice(0, 2))
        assert.equal(client.events.filter(([event]) => event === "food-order:changed").length, 1);
      for (const client of clients.slice(2))
        assert.equal(client.events.filter(([event]) => event === "food-order:changed").length, 0);
      const ownerEvents = clients[2].events.filter(([event]) => event === "webhook:changed");
      assert.equal(ownerEvents.length, 2);
      assert.deepEqual(ownerEvents[1][1], { id: box.id });
      for (const client of [clients[0], clients[1], clients[3], clients[4]])
        assert.equal(client.events.filter(([event]) => event === "webhook:changed").length, 0);
    } finally {
      for (const client of clients) client.ws.close();
      realtime.close();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
