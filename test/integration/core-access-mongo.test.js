const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");
const AuthSession = require("../../models/AuthSession");
const UserActivity = require("../../models/UserActivity");
const auth = require("../../services/auth");
const controls = require("../../services/accountControl");
const realtime = require("../../services/realtime");
const ssh = require("../../services/sshTerminal");
const totp = require("../../services/totp");
const secretCrypto = require("../../services/secretCrypto");
const { until, httpClient, socketClient } = require("../helpers/core-client");
const uri = process.env.MONGO_URI || "";

test(
  "core authority follows account changes, revocation and session expiry",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_core_access"));
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const password = "core-access-test-password";
    const hash = await bcrypt.hash(password, 8);
    const people = await User.create(
      ["actor", "target", "other"].map(name => ({
        name,
        username: "core_" + name,
        email: name + "@example.invalid",
        passwordHash: hash,
        role: name === "other" ? "user" : "admin",
        settings: { loginAlerts: false }
      }))
    );
    const [actor, target, other] = people;
    const server = createApp().listen(0, "127.0.0.1");
    realtime.init(server);
    const sockets = [];
    const originalInput = ssh.input;
    let inputCalls = 0;
    ssh.input = () => inputCalls++;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      async function device(user = target, expiresInMs) {
        const session = await auth.createSession(user, { ip: "127.0.0.1", get: () => "Core test" });
        const verified = await auth.verifySession(session.token);
        if (expiresInMs)
          await AuthSession.updateOne(
            { _id: verified.sessionId },
            { $set: { expiresAt: new Date(Date.now() + expiresInMs) } }
          );
        const client = await httpClient(base, session.token);
        const live = await socketClient(base, session.token, realtime);
        sockets.push(live);
        return { ...client, live, token: session.token, sessionId: verified.sessionId };
      }
      const admin = await device(actor);
      const outsider = await device(other);
      let current = await device();
      const profile = "/api/auth/login-security";
      const isSessionChange = ([event]) => event === "auth:sessions-changed";
      const secondary = await device();
      await until(() => current.live.events.some(isSessionChange));
      const beforeRevoke = (await current.request(profile)).payload.data.sessions;
      assert.equal(beforeRevoke.length, 2);
      assert.equal(beforeRevoke.find(entry => entry.current).id, String(current.sessionId));
      assert.ok(beforeRevoke.every(entry => Number.isFinite(Date.parse(entry.lastUsedAt))));
      const sessionPath = "/api/auth/sessions/" + secondary.sessionId;
      assert.equal((await outsider.request(sessionPath, "DELETE")).status, 404);
      assert.equal((await secondary.request("/api/auth/me")).status, 200);
      assert.equal((await current.request(sessionPath, "DELETE")).status, 200);
      await until(() => current.live.events.filter(isSessionChange).length === 2);
      assert.equal(outsider.live.events.some(isSessionChange), false);
      assert.equal(secondary.live.socket.data.sessionInvalid, true);
      assert.equal((await secondary.request("/api/auth/me")).status, 401);
      const remaining = (await current.request(profile)).payload.data.sessions;
      assert.deepEqual(
        remaining.map(entry => entry.id),
        [String(current.sessionId)]
      );
      const activity = await UserActivity.findOne({ user: target._id, type: "session_revoked" }).lean();
      assert.equal(activity.metadata.sessionId, String(secondary.sessionId));
      assert.match(activity.requestId, /^[a-z0-9-]+$/i);
      const patch = body => admin.request("/api/admin/users/" + target._id, "PATCH", body);
      const removed = live => {
        assert.equal(live.socket.data.sessionInvalid, true);
        assert.equal(live.socket.rooms.has(realtime.adminChannel()), false);
        assert.equal(live.socket.rooms.has(realtime.userChannel(target._id)), false);
      };
      assert.equal((await patch({ role: "user" })).status, 200);
      removed(current.live);
      assert.equal((await current.request("/api/auth/me")).status, 401);
      realtime.emitLocalAdmins("core:test-secret", { private: true });
      await until(() => admin.live.events.some(([event]) => event === "core:test-secret"));
      assert.equal(
        current.live.events.some(([event]) => event === "core:test-secret"),
        false
      );
      current = await device();
      assert.deepEqual(await current.live.request("system:tasks-watch", true), { error: "forbidden" });
      assert.equal((await current.request("/api/admin/site-settings")).status, 403);
      assert.equal((await patch({ permissions: { login: false } })).status, 200);
      removed(current.live);
      assert.equal(
        (await current.request("/auth/login")).status,
        200,
        "optional auth treats forbidden account as guest"
      );
      await patch({ permissions: { login: true }, role: "admin" });
      await assert.rejects(auth.verifySession(current.token), "reenabling login cannot revive the revoked credential");

      current = await device();
      await controls.update(target._id, { forcePasswordChange: true }, actor._id);
      removed(current.live);
      assert.equal((await current.request("/api/auth/me")).status, 200);
      assert.equal((await current.request("/api/admin/site-settings")).status, 403);
      const restricted = await socketClient(base, current.token, realtime);
      sockets.push(restricted);
      assert.equal(restricted.socket.data.userId, null, "password recovery session never joins private socket rooms");
      assert.equal(
        restricted.socket.data.sessionInvalid,
        undefined,
        "restricted sockets do not trigger a login redirect loop"
      );
      assert.deepEqual(await restricted.request("system:tasks-watch", true), { error: "forbidden" });
      const kept = current.sessionId;
      assert.equal(
        (
          await current.request("/api/auth/password/change", "POST", {
            currentPassword: password,
            newPassword: "updated-core-test-password"
          })
        ).status,
        200
      );
      assert.equal(String((await auth.verifySession(current.token)).sessionId), String(kept));

      current = await device();
      const survivor = await device();
      assert.equal((await current.request("/api/auth/logout", "POST", {})).status, 200);
      removed(current.live);
      await assert.rejects(auth.verifySession(current.token));
      assert.ok(await auth.verifySession(survivor.token));
      assert.equal(survivor.live.socket.data.sessionInvalid, undefined);
      const sibling = await device();
      await auth.changePassword(
        target._id,
        "updated-core-test-password",
        "next-core-test-password",
        survivor.sessionId
      );
      removed(sibling.live);
      assert.ok(await auth.verifySession(survivor.token));
      const secondFactorSibling = await device();
      const secret = totp.generateSecret();
      await User.updateOne(
        { _id: target._id },
        { $set: { "settings.f2a.pendingSecret": secretCrypto.encrypt(secret) } }
      );
      assert.ok(await auth.confirmTwoFactorSetup(target._id, totp.totpAt(secret, Date.now()), survivor.sessionId));
      removed(secondFactorSibling.live);
      const disableSibling = await device();
      assert.equal(await auth.disableTwoFactor(target._id, totp.totpAt(secret, Date.now()), survivor.sessionId), true);
      removed(disableSibling.live);

      const racing = await auth.createSession(target, { ip: "127.0.0.1", get: () => "Handshake race" });
      const originalVerify = auth.verifySession;
      let verifications = 0;
      let releaseHandshake;
      auth.verifySession = async token => {
        if (token === racing.token && ++verifications === 2)
          await new Promise(resolve => {
            releaseHandshake = resolve;
          });
        return originalVerify(token);
      };
      try {
        const connecting = socketClient(base, racing.token, realtime);
        await until(() => Boolean(releaseHandshake));
        await auth.revokeSession(racing.token);
        releaseHandshake();
        const rejected = await connecting;
        sockets.push(rejected);
        assert.equal(rejected.socket.data.sessionInvalid, true);
        assert.equal(
          rejected.socket.rooms.has(realtime.adminChannel()),
          false,
          "logout during handshake cannot leave an authenticated room"
        );
      } finally {
        releaseHandshake?.();
        auth.verifySession = originalVerify;
      }

      const expiring = await device(target, 1500);
      await until(() => expiring.live.socket.data.sessionInvalid === true);
      removed(expiring.live);
      await assert.rejects(auth.verifySession(expiring.token));
      const externalChange = await device();
      await User.updateOne({ _id: target._id }, { $set: { role: "user" } });
      externalChange.live.send("ssh:input", "must not execute");
      await until(() => externalChange.live.socket.data.sessionInvalid === true);
      assert.equal(inputCalls, 0, "packet authorization does not retain a cached admin role");
      const credential = await auth.createApiKey(target._id, "Core policy test");
      assert.ok(await auth.authenticateApiKey(credential.key));
      const policyClient = await device();
      await User.updateOne({ _id: target._id }, { $set: { "permissions.login": false } });
      assert.equal(
        (await policyClient.request("/api/auth/me")).status,
        403,
        "HTTP checks current policy even without explicit session revocation"
      );
      assert.equal((await policyClient.request("/auth/login")).status, 200);
      assert.equal(await auth.authenticateApiKey(credential.key), null, "API key checks fresh account policy");
      await User.updateOne(
        { _id: target._id },
        { $set: { "permissions.login": true, "accountControl.forcePasswordChange": true } }
      );
      assert.equal(
        await auth.authenticateApiKey(credential.key),
        null,
        "API keys cannot bypass mandatory password change"
      );
      await User.updateOne({ _id: target._id }, { $set: { "accountControl.forcePasswordChange": false } });
      assert.equal((await outsider.request("/api/auth/me")).status, 200, "other accounts remain authenticated");
      for (const disabled of [{ active: false }, { status: "banned" }]) {
        await patch({ role: "admin", active: true, status: "active" });
        const denied = await device();
        await patch(disabled);
        removed(denied.live);
        await assert.rejects(auth.verifySession(denied.token));
      }
      const legacyId = new mongoose.Types.ObjectId();
      await User.collection.insertOne({
        _id: legacyId,
        name: "Legacy",
        email: "legacy@example.invalid",
        passwordHash: "unused",
        settings: { loginAlerts: false }
      });
      const legacy = await device(await User.findById(legacyId));
      assert.equal(
        (await auth.verifySession(legacy.token)).user.role,
        "user",
        "old records retain schema defaults during fresh policy checks"
      );
      assert.deepEqual(await legacy.live.request("system:tasks-watch", true), { error: "forbidden" });
      assert.equal((await legacy.request("/api/auth/me")).status, 200);
      const legacyKey = await auth.createApiKey(legacyId, "Legacy policy");
      assert.equal((await auth.authenticateApiKey(legacyKey.key)).role, "user");
    } finally {
      ssh.input = originalInput;
      for (const live of sockets) live.ws.close();
      realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
