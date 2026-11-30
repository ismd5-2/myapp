const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const AuthSession = require("../../models/AuthSession");
const AuthToken = require("../../models/AuthToken");
const AuditLog = require("../../models/AuditLog");
const UserActivity = require("../../models/UserActivity");
const { httpClient, socketClient, until } = require("../helpers/core-client");

test(
  "account logout-all, personal activity, owned key editing and admin verified email changes",
  {
    timeout: 90000,
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") &&
      "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_account_openapi" });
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
      await User.init();
      const accounts = await User.create(
        ["admin", "member", "other", "editor"].map(name => ({
          name,
          username: "account_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "admin" ? "admin" : "user",
          permissions: { admin: name === "editor" ? ["users.read", "users.write"] : [] },
          settings: { loginAlerts: false },
          emailVerification: { verified: true, required: true }
        }))
      );
      const [admin, member, other, editor] = accounts;
      const base = "http://127.0.0.1:" + server.address().port;
      const session = user => services.auth.createSession(user, { ip: "127.0.0.1", get: () => "Account fixture" });
      const sessions = await Promise.all(accounts.map(session));
      const [manage, own, outsider, delegated] = await Promise.all(sessions.map(s => httpClient(base, s.token)));
      const second = await session(member);
      const live = await socketClient(base, second.token, services.realtime);
      sockets.push(live);
      const activity = await own.request("/api/auth/activity");
      assert.equal(activity.status, 200);
      assert.equal(activity.payload.data.items.filter(item => item.type === "login").length, 2);
      assert.equal((await outsider.request("/api/auth/activity")).payload.data.items.length, 1);
      assert.equal((await own.request("/api/auth/profile", "PATCH", { name: "New name" })).status, 200);
      const created = await own.request("/api/auth/api-keys", "POST", {
        name: "Private integration",
        scopes: ["profile.read"]
      });
      assert.equal(created.status, 201);
      const key = created.payload.data;
      assert.equal((await outsider.request("/api/auth/api-keys/" + key.id, "PATCH", { name: "stolen" })).status, 404);
      assert.equal((await outsider.request("/api/auth/api-keys/" + key.id + "/usage")).status, 404);
      assert.equal(
        (await own.request("/api/auth/api-keys/" + key.id, "PATCH", { scopes: ["users.read"] })).status,
        403
      );
      const edited = await own.request("/api/auth/api-keys/" + key.id, "PATCH", {
        name: "Updated integration",
        scopes: ["profile.read", "profile.write"],
        rateLimit: 9999
      });
      assert.equal(edited.status, 200);
      assert.equal(edited.payload.data.rateLimit, 120, "owners cannot raise their quota");
      assert.equal(edited.payload.data.key, undefined);
      assert.equal((await own.request("/api/auth/api-keys/" + key.id + "/usage")).status, 200);
      const history = (await own.request("/api/auth/activity")).payload.data.items;
      for (const type of ["profile_updated", "api_key_created", "api_key_updated"])
        assert.ok(history.some(item => item.type === type));
      assert.equal(JSON.stringify(history).includes(key.key), false);
      assert.equal((await own.request("/api/auth/sessions", "DELETE")).status, 200);
      await until(() => !live.socket.rooms.has(services.realtime.userChannel(member._id)));
      await assert.rejects(services.auth.verifySession(second.token));
      await assert.rejects(services.auth.verifySession(sessions[1].token));
      assert.equal(own.jar.auth_token, "");
      assert.equal((await outsider.request("/api/auth/me")).status, 200);
      assert.ok(await services.auth.authenticateApiKey(key.key), "logout does not revoke separate API keys");
      assert.equal(await UserActivity.countDocuments({ user: member._id, type: "sessions_revoked" }), 1);
      assert.equal(
        (await outsider.request("/api/auth/email", "PATCH", { email: "blocked@example.invalid" })).status,
        403
      );
      assert.equal(
        (
          await delegated.request("/api/admin/users/" + member._id + "/email", "PATCH", {
            email: "blocked@example.invalid"
          })
        ).status,
        403
      );
      assert.equal(
        (await manage.request("/api/admin/users/" + member._id + "/email", "PATCH", { email: "invalid" })).status,
        400
      );
      assert.equal(
        (await manage.request("/api/admin/users/" + member._id + "/email", "PATCH", { email: other.email })).status,
        409
      );
      const targetSession = await session(member);
      await AuthToken.create({
        user: member._id,
        type: "password_reset",
        tokenHash: "previous-mailbox-token",
        expiresAt: new Date(Date.now() + 60000)
      });
      const original = AuditLog.create;
      AuditLog.create = async () => {
        throw new Error("audit fault");
      };
      try {
        const failed = await manage.request("/api/admin/users/" + member._id + "/email", "PATCH", {
          email: "rollback@example.invalid"
        });
        assert.equal(failed.status, 503);
      } finally {
        AuditLog.create = original;
      }
      assert.equal((await User.findById(member._id)).email, member.email);
      assert.ok(await services.auth.verifySession(targetSession.token), "audit failure rolls back session revocation");
      assert.ok(await AuthToken.exists({ user: member._id }), "audit failure rolls back token removal");
      const changed = await manage.request("/api/admin/users/" + member._id + "/email", "PATCH", {
        email: " CHANGED@example.invalid "
      });
      assert.equal(changed.status, 200);
      assert.equal(changed.payload.data.user.email, "changed@example.invalid");
      assert.equal(changed.payload.data.user.emailVerification.verified, true);
      assert.equal(await AuthToken.countDocuments({ user: member._id }), 0);
      await assert.rejects(services.auth.verifySession(targetSession.token));
      assert.equal(await UserActivity.countDocuments({ user: member._id, type: "email_changed", source: "admin" }), 1);
      const self = await manage.request("/api/auth/email", "PATCH", { email: "admin-new@example.invalid" });
      assert.equal(self.status, 200);
      assert.equal((await manage.request("/api/auth/me")).payload.data.user.email, "admin-new@example.invalid");
      assert.equal(await AuditLog.countDocuments({ action: "user.email_change" }), 2);
      const logout = await outsider.request("/api/auth/logout", "POST");
      assert.equal(logout.status, 200);
      assert.equal(await UserActivity.countDocuments({ user: other._id, type: "logout" }), 1);
      assert.equal(await AuthSession.countDocuments({ user: member._id, revokedAt: null }), 0);
    } finally {
      for (const live of sockets) live.ws.close();
      services.realtime.close();
      await services.realtimeCluster.stop();
      await services.cache.stop();
      services.apiManagement.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
