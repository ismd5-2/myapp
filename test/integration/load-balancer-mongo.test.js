const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const AuthSession = require("../../models/AuthSession");
const Config = require("../../models/LoadBalancerConfig");
const auth = require("../../services/auth");
const realtime = require("../../services/realtime");
const updater = require("../../services/systemUpdates");
const lb = require("../../services/loadBalancer");
const { until, httpClient, socketClient } = require("../helpers/core-client");
const uri = process.env.MONGO_URI || "";
test(
  "LB inventory CAS, delegated access, recent auth, socket cleanup and real host acknowledgement boundary",
  { timeout: 60000, skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri) && "requires disposable app_ci" },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_lb_panel" });
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const [admin, reader, outsider] = await User.create(
      ["admin", "reader", "outsider"].map(name => ({
        name,
        username: "lb_" + name,
        email: name + "@example.invalid",
        passwordHash: "unused",
        role: name === "admin" ? "admin" : "user",
        permissions: { admin: name === "reader" ? ["loadbalancer.read"] : [] },
        settings: { loginAlerts: false }
      }))
    );
    const server = createApp().listen(0, "127.0.0.1");
    realtime.init(server);
    const original = updater.run,
      sockets = [];
    let controls = 0,
      available = false;
    updater.run = async command => {
      if (command === "lb-status")
        return { available: true, configured: available, revision: "a".repeat(64), nodes: [], history: [] };
      if (command.startsWith("lb-control ")) {
        controls++;
        return { accepted: true, job: { id: "test-job", status: "queued" } };
      }
      throw new Error("unexpected command");
    };
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port,
        path = "/api/admin/core/load-balancer";
      async function client(user) {
        const session = await auth.createSession(user, { ip: "127.0.0.1", get: () => "LB test" });
        return {
          client: await httpClient(base, session.token),
          token: session.token,
          id: (await auth.verifySession(session.token)).sessionId
        };
      }
      const a = await client(admin),
        r = await client(reader),
        o = await client(outsider);
      assert.equal((await o.client.request(path)).status, 403);
      assert.equal((await r.client.request(path)).status, 200);
      assert.equal((await r.client.request(path + "/configuration", "PUT", { revision: 0, nodes: [] })).status, 403);
      const live = await socketClient(base, r.token, realtime);
      sockets.push(live);
      assert.ok((await live.request("system:loadbalancer-watch", true)).configuration);
      const input = {
        revision: 0,
        nodes: [{ id: "app-a", name: "App A", address: "10.0.0.2", instanceId: "instance-a", slot: "a" }]
      };
      const writes = await Promise.all([
        a.client.request(path + "/configuration", "PUT", input),
        a.client.request(path + "/configuration", "PUT", input)
      ]);
      assert.deepEqual(writes.map(x => x.status).sort(), [200, 409]);
      assert.equal((await Config.findById("cluster")).revision, 1);
      await until(() => live.events.some(([event]) => event === "system:loadbalancer"));
      const request = { action: "enable", revision: "a".repeat(64) };
      assert.equal((await a.client.request(path + "/actions", "POST", request)).status, 409);
      assert.equal(controls, 0);
      available = true;
      assert.equal(
        (await a.client.request(path + "/actions", "POST", { ...request, revision: "b".repeat(64) })).status,
        409
      );
      assert.equal(controls, 0);
      assert.equal((await a.client.request(path + "/actions", "POST", request)).status, 202);
      assert.equal(controls, 1);
      await AuthSession.updateOne(
        { _id: a.id },
        { $set: { createdAt: new Date(Date.now() - 600000), reauthenticatedAt: new Date(Date.now() - 600000) } }
      );
      assert.equal((await a.client.request(path + "/actions", "POST", request)).status, 403);
      assert.equal(controls, 1);
      assert.equal((await r.client.request("/api/auth/logout", "POST", {})).status, 200);
      assert.equal(live.socket.data.sessionInvalid, true);
    } finally {
      for (const socket of sockets) socket.ws.close();
      updater.run = original;
      lb.close();
      realtime.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
