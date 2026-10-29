const { deviceFetch } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app"),
  User = require("../../models/User"),
  AuditLog = require("../../models/AuditLog");
const auth = require("../../services/auth"),
  audit = require("../../services/audit"),
  realtime = require("../../services/realtime");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);
test(
  "admin history stores redacted changes, filters/paginates and restricts HTTP/socket data",
  { skip: !isolated && "requires disposable app_ci MongoDB" },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_audit_history"));
    const server = require("node:http").createServer(createApp());
    const clients = [];
    const temporaryRoot = await require("node:fs/promises").mkdtemp(
      require("node:path").join(require("node:os").tmpdir(), "audit-addon-")
    );
    process.env.ADDON_ROOT = temporaryRoot;
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const tokens = [],
        people = [];
      for (const [index, role] of ["admin", "moderator", "user"].entries()) {
        const person = await User.create({
          name: role,
          username: "audit" + index,
          email: "audit" + index + "@example.invalid",
          passwordHash: "unused",
          role,
          settings: { loginAlerts: false }
        });
        people.push(person);
        tokens.push((await auth.createSession(person, { ip: "127.0.0.1", get: () => "test" })).token);
      }
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      realtime.init(server);
      const base = "http://127.0.0.1:" + server.address().port;
      const request = async (path, token = tokens[0], method = "GET", body) => {
        const response = await deviceFetch(base + path, {
          method,
          headers: { ...(token ? { authorization: "Bearer " + token } : {}), "content-type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {})
        });
        return { httpStatus: response.status, ...(await response.json()) };
      };
      assert.equal((await request("/api/admin/audit", null)).httpStatus, 401);
      for (const token of tokens.slice(1)) assert.equal((await request("/api/admin/audit", token)).httpStatus, 403);
      for (const token of [...tokens, undefined]) clients.push(await connect(base.replace("http:", "ws:"), token));
      const key = "audit_test_password";
      assert.equal(
        (await request("/api/admin/configs", tokens[0], "POST", { key, value: "secret-before", type: "string" })).code,
        201
      );
      assert.equal((await request("/api/admin/configs/" + key, tokens[0], "PUT", { value: "secret-after" })).code, 200);
      const update = await AuditLog.findOne({ action: "config.update", target: key }).lean();
      assert.equal(update.before.value, audit.REDACTED);
      assert.equal(update.after.value, audit.REDACTED);
      assert.equal(update.changes.find(change => change.field === "value").before, audit.REDACTED);
      assert.doesNotMatch(JSON.stringify(update), /secret-before|secret-after/);
      assert.equal(
        (await request("/api/admin/users/" + people[2]._id, tokens[0], "PATCH", { role: "moderator" })).code,
        200
      );
      const role = await AuditLog.findOne({ action: "user.update" }).lean();
      assert.equal(role.before.role, "user");
      assert.equal(role.after.role, "moderator");
      const installed = await request("/api/admin/addons/examples/personal-notes/install", tokens[0], "POST", {});
      assert.equal(installed.code, 200);
      const installation = await AuditLog.findOne({ action: "addon.install", target: "personal-notes" }).lean();
      assert.equal(installation.before, null);
      assert.ok(installation.after.version);
      assert.equal(
        (await request("/api/admin/addons/personal-notes/access", tokens[0], "POST", { access: "moderator" })).code,
        200
      );
      const access = await AuditLog.findOne({ action: "addon.access" }).lean();
      assert.equal(access.after.access, "moderator");
      assert.equal(
        (
          await request("/api/admin/addons/personal-notes/uninstall", tokens[0], "POST", {
            confirmation: "personal-notes",
            deleteData: false
          })
        ).code,
        200
      );
      const uninstall = await AuditLog.findOne({ action: "addon.uninstall" }).lean();
      assert.equal(uninstall.after, null);
      assert.ok(uninstall.before.version);
      // Read-time sanitization also protects legacy key/value metadata.
      const legacy = await AuditLog.create({
        actor: people[0]._id,
        action: "legacy.update",
        resource: "config",
        metadata: { key: "smtp_password", value: "legacy-secret" }
      });
      const detail = await request("/api/admin/audit/" + legacy._id);
      assert.equal(detail.data.metadata.value, audit.REDACTED);
      assert.equal(detail.data.actor.name, "admin");
      assert.equal((await request("/api/admin/audit/" + legacy._id, tokens[1])).httpStatus, 403);
      const first = await request("/api/admin/audit?limit=1&resource=config");
      assert.equal(first.data.items.length, 1);
      assert.ok(first.data.nextCursor);
      const second = await request("/api/admin/audit?limit=1&resource=config&cursor=" + first.data.nextCursor);
      assert.notEqual(second.data.items[0]._id, first.data.items[0]._id);
      assert.equal((await request("/api/admin/audit?from=invalid")).httpStatus, 400);
      assert.equal((await request("/api/admin/audit?actor=invalid")).httpStatus, 400);
      assert.equal(
        (await request("/api/admin/audit?after=" + first.data.items[0]._id + "&cursor=" + first.data.items[0]._id))
          .httpStatus,
        400
      );
      const filtered = await request(
        "/api/admin/audit?action=config.update&target=" +
          key +
          "&actor=" +
          people[0]._id +
          "&from=2020-01-01&to=2099-01-01"
      );
      assert.equal(filtered.data.items.length, 1);
      assert.equal(filtered.data.items[0]._id, String(update._id));
      await request("/api/admin/configs/" + key, tokens[0], "DELETE");
      const deletion = await AuditLog.findOne({ action: "config.delete", target: key }).lean();
      assert.equal(deletion.after, null);
      assert.equal(deletion.before.value, audit.REDACTED);
      const retired = await User.create({
        name: "Former Admin",
        username: "retired-audit",
        email: "retired@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const retained = await audit.record({ user: retired }, { action: "history.identity", resource: "history" });
      await User.deleteOne({ _id: retired._id });
      const historical = await request("/api/admin/audit/" + retained._id);
      assert.equal(historical.data.actor, null);
      assert.equal(historical.data.actorSnapshot.name, "Former Admin");
      const newer = await request("/api/admin/audit?after=" + legacy._id);
      assert.ok(newer.data.items.some(item => item.action === "config.delete"));
      const deadline = Date.now() + 3000;
      while (!clients[0].events.some(([event]) => event === "admin:audit") && Date.now() < deadline)
        await new Promise(resolve => setTimeout(resolve, 20));
      assert.ok(clients[0].events.some(([event]) => event === "admin:audit"));
      for (const client of clients.slice(1))
        assert.equal(client.events.filter(([event]) => event === "admin:audit").length, 0);
      for (const [, payload] of clients[0].events.filter(([event]) => event === "admin:audit"))
        assert.deepEqual(Object.keys(payload), ["id"]);
    } finally {
      for (const client of clients) client.ws.close();
      realtime.close();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await require("node:fs/promises").rm(temporaryRoot, { recursive: true, force: true });
    }
  }
);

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
