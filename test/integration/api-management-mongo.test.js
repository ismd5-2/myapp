const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const ApiKey = require("../../models/ApiKey");
const Usage = require("../../models/ApiUsageHour");
const RateLimitHit = require("../../models/RateLimitHit");
const AuditLog = require("../../models/AuditLog");
const services = require("../../services");
const { httpClient, socketClient, until } = require("../helpers/core-client");

test(
  "API management enforces owner/grants, atomic rotation, shared quotas, private usage and lifecycle audit",
  {
    timeout: 90000,
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") &&
      "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_api_management" });
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const server = createApp().listen(0, "127.0.0.1");
    services.realtime.init(server);
    const sockets = [];
    try {
      await new Promise(resolve => server.once("listening", resolve));
      await Promise.all([ApiKey.init(), Usage.init(), RateLimitHit.init()]);
      const [manager, reader, owner, outsider] = await User.create(
        ["manager", "reader", "owner", "outsider"].map(name => ({
          name,
          username: "api_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          permissions: {
            admin: ["manager", "owner"].includes(name) ? ["api.write"] : name === "reader" ? ["api.read"] : []
          },
          settings: { loginAlerts: false }
        }))
      );
      const base = "http://127.0.0.1:" + server.address().port;
      const clients = [];
      for (const user of [manager, reader, owner, outsider]) {
        const session = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "API test" });
        const client = await httpClient(base, session.token);
        client.live = await socketClient(base, session.token, services.realtime);
        sockets.push(client.live);
        clients.push(client);
      }
      const [admin, read, own, other] = clients;
      const path = "/api/admin/core/api-management";
      assert.equal((await other.request(path)).status, 403);
      assert.equal((await read.request(path, "POST", { name: "blocked" })).status, 403);
      assert.equal(
        (await admin.request(path, "POST", { user: String(owner._id), scopes: ["users.read"] })).status,
        403
      );
      assert.equal((await admin.request(path, "POST", { rateLimit: 0 })).status, 400);
      assert.equal((await admin.request(path, "POST", { expiresAt: "invalid" })).status, 400);
      const denied = await admin.request(path, "POST", { user: String(owner._id), scopes: ["profile.read"] });
      assert.equal(denied.status, 403);
      assert.equal(denied.payload.data?.key, undefined);
      assert.equal(await ApiKey.countDocuments(), 0);
      const created = await own.request(path, "POST", {
        name: "External app",
        user: String(owner._id),
        scopes: ["profile.read"],
        rateLimit: 2,
        expiresAt: new Date(Date.now() + 86400000).toISOString()
      });
      assert.equal(created.status, 201);
      const credential = created.payload.data;
      await until(() => read.live.events.some(([event]) => event === "core:api-management"));
      assert.equal(
        other.live.events.some(([event]) => event === "core:api-management"),
        false
      );
      await until(() => own.live.events.some(([event]) => event === "account:api-keys"));
      const list = await read.request(path);
      assert.equal(list.payload.data.total, 1);
      assert.doesNotMatch(JSON.stringify(list.payload), /keyHash|qit_/);
      const directory = await read.request(path + "/scopes");
      assert.equal(directory.status, 200);
      assert.ok(directory.payload.data.scopes.includes("profile.read"));
      assert.equal((await other.request(path + "/scopes")).status, 403);
      const filtered = await read.request(path + "?q=external&status=active&page=1&limit=1");
      assert.equal(filtered.payload.data.total, 1);
      assert.equal(filtered.payload.data.items[0].name, "External app");
      const later = await read.request(path + "?q=external&status=active&page=2&limit=1");
      assert.equal(later.payload.data.total, 1);
      assert.deepEqual(later.payload.data.items, []);
      assert.equal((await read.request(path + "?q=.*")).payload.data.total, 0);
      assert.equal((await other.request("/api/auth/api-keys/" + credential.id + "/rotate", "POST", {})).status, 404);
      assert.equal((await other.request("/api/auth/api-keys/" + credential.id, "DELETE")).status, 404);
      assert.equal((await admin.request(path + "/" + credential.id, "PATCH", { scopes: ["users.read"] })).status, 403);
      const call = (key, route = "/me") => fetch(base + "/api/core/v1" + route, { headers: { "x-api-key": key } });
      const position = Date.now() % 60000;
      if (position > 57000) await new Promise(resolve => setTimeout(resolve, 60010 - position));
      const results = await Promise.all(Array.from({ length: 6 }, () => call(credential.key)));
      assert.equal(results.filter(response => response.status === 200).length, 2);
      assert.equal(results.filter(response => response.status === 429).length, 4);
      assert.ok(results.some(response => response.headers.get("Retry-After")));
      assert.equal(results[0].headers.get("RateLimit-Limit"), "2");
      await services.apiManagement.flush();
      const metric = (await read.request(path)).payload.data.items[0].usage;
      assert.equal(metric.requests, 6);
      assert.equal(metric.limited, 4);
      const before = await ApiKey.findById(credential.id).lean();
      const forbidden = await admin.request(path + "/" + credential.id + "/rotate", "POST", {});
      assert.equal(forbidden.status, 404);
      assert.equal(forbidden.payload.data?.key, undefined);
      assert.equal((await ApiKey.findById(credential.id).lean()).keyHash, before.keyHash);
      const second = await services.auth.createApiKey(manager._id, "Independent quota", {
        scopes: ["notifications.read"]
      });
      assert.equal((await call(second.key, "/notifications")).status, 200);
      assert.equal((await call(second.key)).status, 403);
      const rotated = await own.request("/api/auth/api-keys/" + credential.id + "/rotate", "POST", {});
      assert.equal(rotated.status, 201);
      assert.equal(rotated.payload.data.id, credential.id);
      assert.equal((await call(credential.key)).status, 401);
      assert.equal((await call(rotated.payload.data.key)).status, 429, "rotation keeps quota");
      const race = await Promise.all([
        admin.request(path + "/" + second.id + "/rotate", "POST", {}),
        admin.request(path + "/" + second.id + "/rotate", "POST", {})
      ]);
      const issued = race.filter(result => result.status === 201).map(result => result.payload.data.key);
      assert.ok(issued.length >= 1);
      assert.equal(
        (await Promise.all(issued.map(key => services.auth.authenticateApiKey(key)))).filter(Boolean).length,
        1,
        "only the final issued credential is valid"
      );
      const changed = await admin.request(path + "/" + credential.id, "PATCH", {
        name: "Updated",
        rateLimit: 8,
        scopes: ["profile.read"]
      });
      assert.equal(changed.status, 200);
      assert.equal((await call(rotated.payload.data.key)).status, 200);
      await ApiKey.updateOne({ _id: credential.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      assert.equal((await call(rotated.payload.data.key)).status, 401);
      const expired = await read.request(path + "?status=expired");
      assert.equal(expired.payload.data.total, 1);
      await ApiKey.updateOne({ _id: credential.id }, { $set: { expiresAt: null } });
      await User.updateOne({ _id: owner._id }, { $set: { active: false } });
      assert.equal((await call(rotated.payload.data.key)).status, 401);
      await User.updateOne({ _id: owner._id }, { $set: { active: true } });
      assert.equal((await admin.request(path + "/" + credential.id, "DELETE")).status, 200);
      assert.equal((await call(rotated.payload.data.key)).status, 401);
      assert.equal((await read.request(path + "?status=revoked")).payload.data.total, 1);
      await services.apiManagement.flush();
      const history = await read.request(path + "/" + credential.id + "/usage");
      assert.equal(history.status, 200);
      assert.equal(history.payload.data.length, 1);
      assert.ok(history.payload.data[0].requests >= 8);
      assert.doesNotMatch(JSON.stringify(history.payload), /keyHash|qit_|External app/);
      assert.equal(await Usage.countDocuments({ key: credential.id }), 1, "concurrent hits share one hour bucket");
      const audit = await AuditLog.find({ resource: "api_key" }).lean();
      for (const action of ["create", "update", "rotate", "revoke"])
        assert.ok(audit.some(item => item.action === "api_key." + action));
      assert.doesNotMatch(JSON.stringify(audit), /keyHash|qit_/);
      const indexes = await Usage.collection.indexes();
      assert.ok(indexes.some(index => index.expireAfterSeconds === 0 && index.key.expiresAt === 1));
      assert.equal(
        (await fetch(base + path, { headers: { "x-api-key": second.key } })).status,
        401,
        "API keys cannot administer credentials"
      );
      await User.updateOne({ _id: owner._id }, { $set: { "permissions.admin": ["users.read"] } });
      const privileged = await services.auth.createApiKey(owner._id, "Live grant", { scopes: ["users.read"] });
      assert.equal((await call(privileged.key, "/users")).status, 200);
      await User.updateOne({ _id: owner._id }, { $set: { "permissions.admin": [] } });
      assert.equal((await call(privileged.key, "/users")).status, 403, "scope follows live owner grants");
      const legacy = await services.auth.createApiKey(owner._id, "Legacy defaults");
      await ApiKey.collection.updateOne({ _id: legacy.id }, { $unset: { scopes: "", rateLimit: "" } });
      const legacyItem = (await read.request(path)).payload.data.items.find(item => item._id === String(legacy.id));
      assert.deepEqual(legacyItem.scopes, ["profile.read"]);
      assert.equal(legacyItem.rateLimit, 120);
      assert.equal((await call(legacy.key)).status, 200);
      assert.equal((await own.request("/api/auth/api-keys/" + legacy.id + "/rotate", "POST", {})).status, 201);
      const original = RateLimitHit.findOneAndUpdate;
      RateLimitHit.findOneAndUpdate = () => ({
        lean: async () => {
          throw new Error("store unavailable");
        }
      });
      try {
        const fresh = await services.auth.createApiKey(owner._id, "Fail closed");
        assert.equal((await call(fresh.key)).status, 503);
      } finally {
        RateLimitHit.findOneAndUpdate = original;
      }
    } finally {
      await services.apiManagement.flush();
      services.apiManagement.stop();
      sockets.forEach(socket => socket.ws.close());
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
