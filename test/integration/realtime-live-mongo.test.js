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

async function connect(base, token, jar = {}, options = {}) {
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
  let id;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Socket handshake timed out")), 5000);
    ws.addEventListener("error", reject, { once: true });
    ws.addEventListener("message", event => {
      const packet = String(event.data);
      if (packet.startsWith("0")) ws.send("40" + JSON.stringify({ token, ...options }));
      else if (packet.startsWith("40")) {
        id = JSON.parse(packet.slice(2)).sid;
        clearTimeout(timer);
        resolve();
      } else if (packet.startsWith("42")) events.push(JSON.parse(packet.slice(2)));
      else if (packet === "2") ws.send("3");
    });
  });
  return { ws, events, socket: realtime.io.sockets.sockets.get(id) };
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

test(
  "combined activity, scoped snapshots and API Monitor demand survive real session checks",
  {
    skip: !isolated && "requires disposable app_ci MongoDB",
    timeout: 30000
  },
  async t => {
    const { until } = require("../helpers/core-client");
    const cluster = require("../../services/realtimeCluster");
    const analytics = require("../../services/analytics");
    const users = require("../../services/userPresence");
    const monitor = require("../../services/apiMonitor");
    const Session = require("../../models/Session");
    const relayed = [];
    t.mock.method(cluster, "publish", async (type, payload) => relayed.push({ type, ...payload }));
    const handler = t.mock.method(cluster, "setHandler").mock;
    const app = require("express")();
    app.use(monitor.middleware);
    app.get("/api/demo", (_req, res) => res.json({ ok: true }));
    const server = http.createServer(app);
    let admin, member;
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_realtime_load"));
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({ analytics_enabled: true });
      const create = async role => {
        const user = await User.create({
          name: role,
          username: "live-" + role,
          email: role + "@example.invalid",
          passwordHash: "unused",
          role
        });
        return auth.createSession(user, { ip: "127.0.0.1", get: () => "test" });
      };
      const visitorId = "visitor-live",
        sessionId = "session-live";
      const visit = await require("../../models/Visit").create({ visitorId, sessionId, path: "/real" });
      await Session.create({ visitorId, sessionId, source: { kind: "direct" }, lastVisitAt: visit.createdAt });
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      realtime.init(server);
      const receive = handler.calls[0].arguments[0];
      const base = "127.0.0.1:" + server.address().port;
      admin = await connect("ws://" + base, (await create("admin")).token, {}, { scopedAdminFeeds: true });
      member = await connect("ws://" + base, (await create("user")).token, {
        qit_cookie_consent: "v1_analytics",
        visitor_id: visitorId,
        session_id: sessionId
      });
      const send = async (client, event, data) => {
        const processed = require("node:events").once(client.socket, event);
        client.ws.send("42" + JSON.stringify([event, data]));
        await processed;
      };
      const liveSignals = () => relayed.filter(item => item.event?.startsWith("api-monitor:")).map(item => item.event);
      const request = async () => (await fetch("http://" + base + "/api/demo")).json();
      const total = monitor.stats().total;
      await request();
      assert.equal(monitor.stats().total, total + 1);
      assert.deepEqual(liveSignals(), []);
      await receive({ source: "other", type: "api-monitor-watch-state", payload: { watching: true } });
      await request();
      assert.deepEqual(liveSignals(), ["api-monitor:start", "api-monitor:finish"]);
      await receive({ source: "other", type: "api-monitor-watch-state", payload: { watching: false } });
      await send(member, "api-monitor:watch", true);
      assert.equal(realtime.apiMonitorWatching(), false);
      await send(admin, "api-monitor:watch", true);
      await request();
      await until(() => admin.events.some(([name]) => name === "api-monitor:finish"));
      assert.equal(
        member.events.some(([name]) => name.startsWith("api-monitor:")),
        false
      );
      await send(admin, "api-monitor:watch", false);
      assert.equal(realtime.apiMonitorWatching(), false);
      const meta = {
        client: { platform: "Android", viewportWidth: 390 },
        path: "/real",
        visible: true,
        visitId: String(visit._id)
      };
      member.ws.send("421" + JSON.stringify(["auth:activity", meta]));
      await until(() => users.snapshot(member.socket.data.userId).online);
      assert.equal(analytics.onlineSnapshot().visitors, 0, "legacy auth payload must not create a visit");
      const lookup = t.mock.method(Session, "findOne").mock;
      const verify = t.mock.method(auth, "verifySession").mock;
      const tick = { ...meta, client: undefined, useInitialClient: true, trackVisit: true };
      await send(member, "auth:activity", tick);
      await until(() => analytics.onlineSnapshot().items[0]?.source?.kind === "direct");
      assert.equal(verify.callCount(), 1);
      assert.equal(analytics.onlineSnapshot().items[0].client.viewportWidth, 390);
      await send(member, "auth:activity", tick);
      await until(() => relayed.filter(item => item.type === "visitor-presence-touch").length === 2);
      assert.equal(lookup.callCount(), 1);
      await send(admin, "admin:feed", { feed: "analytics", revision: 1 });
      const snapshots = t.mock.method(analytics, "onlineSnapshot").mock;
      const updates = () => relayed.filter(item => item.event === "analytics:changed");
      for (let i = 0; i < 100; i++) realtime.analyticsRecorded(i === 1);
      await until(() => updates().length);
      assert.equal(snapshots.callCount(), 1);
      assert.deepEqual(
        updates().map(item => item.data.proxyWarning),
        [true]
      );
      await send(admin, "admin:feed", { feed: null, revision: 2 });
      realtime.analyticsRecorded(false);
      await until(() => updates().length === 2);
      assert.equal(snapshots.callCount(), 1, "inactive dashboard should not serialize presence");
      const nodes = require("../../services/managementNodes");
      const change = { nodes: true, runs: false };
      const managementEvents = client => client.events.filter(([name]) => name === "management:changed");
      assert.equal(realtime.managementWatching(), false);
      realtime.managementChanged(change);
      await send(admin, "admin:feed", { feed: "management", revision: 3 });
      await nodes.observeManagement(true);
      assert.equal(realtime.managementWatching(), true);
      realtime.managementChanged(change);
      await until(() => managementEvents(admin).length);
      assert.deepEqual(managementEvents(admin), [["management:changed", change]]);
      assert.deepEqual(managementEvents(member), []);
      assert.equal(
        relayed.some(item => item.event === "management:changed"),
        false
      );
      await send(admin, "admin:feed", { feed: null, revision: 4 });
      assert.equal(realtime.managementWatching(), false);
      await send(member, "analytics:revoke", {});
      await send(member, "auth:activity", tick);
      assert.equal(analytics.onlineSnapshot().visitors, 0);
      await send(admin, "api-monitor:watch", true);
      realtime.invalidateAdminAccess(admin.socket.data.userId);
      assert.equal(realtime.apiMonitorWatching(), false);
      verify.mockImplementationOnce(async () => {
        throw Object.assign(new Error("temporary database timeout"), { name: "MongoNetworkTimeoutError" });
      });
      member.ws.send("42" + JSON.stringify(["auth:activity", tick]));
      await until(() => !member.socket.connected);
      assert.equal(
        member.events.some(([event]) => event === "auth:session-replaced"),
        false
      );
      assert.ok(!member.socket.data.sessionInvalid);
    } finally {
      member?.ws.close();
      admin?.ws.close();
      realtime.close();
      analytics.clearPresence();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
