"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");
const Session = require("../../models/AuthSession");
const Device = require("../../models/AdminTrustedDevice");
const Log = require("../../models/SystemLog");
const auth = require("../../services/auth");
const trust = require("../../services/adminDeviceTrust");
const passkeys = require("../../services/passkeys");
const realtime = require("../../services/realtime");
const limiter = require("../../middleware/rateLimit");
const monitor = require("../../services/traceObservability");
const { httpClient, socketClient } = require("../helpers/core-client");
const { authenticator } = require("../helpers/passkey-authenticator");

test(
  "Admin device verification: unknown/familiar, expiry, revocation, signed Passkey/session binding and tied trace cursor",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_admin_device_trust" });
    await mongoose.connection.dropDatabase();
    await Device.init();
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    await require("../../models/Config").create(
      Object.entries(globalThis.configs).map(([key, value]) => ({ key, value, type: "boolean" }))
    );
    const previousUrl = process.env.APP_URL;
    const server = createApp().listen(0, "127.0.0.1");
    const sockets = [];
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      realtime.init(server);
      const password = "admin-device-test-password";
      const [admin, other, ordinary] = await User.create(
        ["admin", "other", "ordinary"].map(name => ({
          name,
          username: "trust_" + name,
          email: name + "@example.invalid",
          passwordHash: bcrypt.hashSync(password, 8),
          role: name === "ordinary" ? "user" : "admin",
          settings: { loginAlerts: false }
        }))
      );
      const login = async (user, credentialVerified = false) => {
        const session = await auth.createSession(
          user,
          { get: () => "test device", ip: "127.0.0.1" },
          { credentialVerified }
        );
        return {
          ...(await httpClient(base, session.token, { deviceProof: false })),
          ...session,
          sessionId: (await auth.verifySession(session.token)).sessionId
        };
      };
      const path = "/api/auth/admin-access";
      const actualLogin = await httpClient(base);
      assert.equal(
        (await actualLogin.request("/api/auth/login", "POST", { identifier: admin.username, password })).status,
        200
      );
      assert.equal(actualLogin.jar[trust.cookieName(admin)], undefined, "login does not enroll a new device");
      assert.equal((await actualLogin.request(path + "/status")).payload.data.verified, false);
      assert.equal((await actualLogin.request("/api/admin/core/tracing/overview")).status, 403);
      assert.equal((await actualLogin.request(path + "/password", "POST", { currentPassword: password })).status, 200);
      const firstProof = actualLogin.jar[trust.cookieName(admin)];
      const count = await Device.countDocuments({ user: admin._id });
      const secondLogin = await httpClient(base);
      assert.equal(
        (await secondLogin.request("/api/auth/login", "POST", { identifier: admin.username, password })).status,
        200
      );
      assert.equal(secondLogin.jar[trust.cookieName(admin)], undefined);
      for (let i = 0; i < 2; i++)
        assert.equal((await secondLogin.request(path + "/status")).payload.data.verified, false);
      assert.equal((await secondLogin.request("/api/admin/core/tracing/overview")).status, 403);
      assert.equal(await Device.countDocuments({ user: admin._id }), count, "new login/status never creates trust");
      assert.equal((await actualLogin.request(path + "/status")).payload.data.verified, true);
      assert.equal(actualLogin.jar[trust.cookieName(admin)], firstProof);
      assert.equal((await actualLogin.request("/api/auth/logout", "POST", {})).status, 200);
      assert.equal(
        (await actualLogin.request("/api/auth/login", "POST", { identifier: admin.username, password })).status,
        200
      );
      assert.equal((await actualLogin.request(path + "/status")).payload.data.verified, true);
      assert.equal(actualLogin.jar[trust.cookieName(admin)], firstProof, "same browser retains its own trust");
      const copiedFreshLogin = await httpClient(base, actualLogin.jar.auth_token, { deviceProof: false });
      assert.equal(
        (await copiedFreshLogin.request(path + "/status")).payload.data.verified,
        false,
        "a login session still requires its own device proof"
      );

      const entry = await login(admin);
      assert.equal((await entry.request("/admin")).status, 200);
      assert.equal((await entry.request("/api/admin/core/tracing/overview")).status, 403);
      assert.equal((await entry.request(path + "/status")).payload.data.verified, false);
      const socket = await socketClient(base, entry.token, realtime);
      sockets.push(socket);
      assert.equal(socket.socket.data.adminAccessVerified, false);
      assert.equal((await socket.request("system:health-watch", true)).error, "forbidden");
      assert.equal((await entry.request(path + "/password", "POST", { currentPassword: "wrong" })).status, 400);
      assert.equal((await entry.request(path + "/password", "POST", { currentPassword: password })).status, 200);
      const proof = entry.jar[trust.cookieName(admin)];
      assert.match(proof, /^[a-f0-9]{64}$/);
      const stored = await Device.findOne({
        user: admin._id,
        tokenHash: require("node:crypto").createHash("sha256").update(proof).digest("hex")
      })
        .select("+tokenHash")
        .lean();
      assert.notEqual(stored.tokenHash, proof);
      assert.equal((await entry.request("/api/admin/core/tracing/overview")).status, 200);
      await Session.updateOne(
        { _id: entry.sessionId },
        { $set: { createdAt: new Date(0), reauthenticatedAt: new Date(0), credentialVerifiedAt: new Date(0) } }
      );
      assert.equal(
        (await entry.request(path + "/status")).payload.data.verified,
        true,
        "verified session survives old five-minute threshold"
      );
      const copiedSession = await httpClient(base, entry.token, { deviceProof: false });
      assert.equal(
        (await copiedSession.request(path + "/status")).payload.data.verified,
        false,
        "session copied without its device proof is unfamiliar"
      );
      const copiedSocket = await socketClient(base, entry.token, realtime);
      sockets.push(copiedSocket);
      assert.equal(
        copiedSocket.socket.data.adminAccessVerified,
        false,
        "copied session cannot subscribe without device proof"
      );
      const familiar = await login(admin);
      await Session.updateOne(
        { _id: familiar.sessionId },
        { $set: { credentialVerifiedAt: null, reauthenticatedAt: null } }
      );
      familiar.jar[trust.cookieName(admin)] = proof;
      const statuses = await Promise.all([familiar.request(path + "/status"), familiar.request(path + "/status")]);
      assert.ok(
        statuses.every(result => result.payload.data.verified),
        "concurrent familiar-device entry is idempotent"
      );
      assert.equal(
        (await familiar.request("/api/auth/reauth-status")).payload.data.recent,
        false,
        "binding a trusted device cannot refresh a credential"
      );
      const stranger = await login(admin);
      assert.equal((await stranger.request(path + "/status")).payload.data.verified, false);
      stranger.jar[trust.cookieName(admin)] = "0".repeat(64);
      assert.equal(
        (await stranger.request(path + "/status")).payload.data.verified,
        false,
        "forged cookie cannot grant access"
      );
      const outsider = await login(other);
      outsider.jar[trust.cookieName(other)] = proof;
      assert.equal(
        (await outsider.request(path + "/status")).payload.data.verified,
        false,
        "proof belongs to one account"
      );
      const user = await login(ordinary);
      assert.equal((await user.request(path + "/status")).status, 403);
      const fresh = await login(other, true);
      assert.equal(
        (await fresh.request(path + "/status")).payload.data.verified,
        false,
        "fresh completed credential login does not enroll an unfamiliar device"
      );
      const legacyProof = require("node:crypto").randomBytes(32).toString("hex");
      const legacy = await Device.create({
        user: other._id,
        tokenHash: require("node:crypto").createHash("sha256").update(legacyProof).digest("hex"),
        expiresAt: new Date(Date.now() + 86400000)
      });
      fresh.jar[trust.cookieName(other)] = legacyProof;
      await Session.updateOne({ _id: fresh.sessionId }, { $set: { adminDevice: legacy._id } });
      assert.equal(
        (await fresh.request(path + "/status")).payload.data.verified,
        false,
        "legacy trust without explicit verification must verify again after rollout"
      );
      assert.equal((await fresh.request(path + "/password", "POST", { currentPassword: password })).status, 200);
      assert.equal((await fresh.request(path + "/status")).payload.data.verified, true);
      await Device.updateOne({ _id: stored._id }, { $set: { expiresAt: new Date(0) } });
      assert.equal(
        (await familiar.request(path + "/status")).payload.data.verified,
        false,
        "expired trust is not accepted before TTL cleanup"
      );
      limiter.reset();
      // A real ES256 Passkey verifies only its own account, browser, session and purpose.
      const key = authenticator();
      const enrollmentReq = {
        user: admin,
        authSessionId: stranger.sessionId,
        cookies: { csrf_token: stranger.jar.csrf_token }
      };
      const registration = await passkeys.registrationOptions(
        admin._id,
        { name: "Admin test key", currentPassword: password },
        enrollmentReq
      );
      await passkeys.registrationVerify(
        admin._id,
        { challengeId: registration.challengeId, response: key.register(registration.options, base) },
        enrollmentReq
      );
      const passkeyLogin = await httpClient(base);
      const loginOptions = (await passkeyLogin.request("/api/auth/login/passkey/options", "POST", {})).payload.data;
      assert.equal(
        (
          await passkeyLogin.request("/api/auth/login/passkey/verify", "POST", {
            challengeId: loginOptions.challengeId,
            response: key.assert(loginOptions.options, base)
          })
        ).status,
        200
      );
      assert.equal(passkeyLogin.jar[trust.cookieName(admin)], undefined, "Passkey login does not enroll a new device");
      assert.equal((await passkeyLogin.request(path + "/status")).payload.data.verified, false);
      assert.equal((await passkeyLogin.request("/api/admin/core/tracing/overview")).status, 403);
      const options = (await stranger.request(path + "/passkey/options", "POST", {})).payload.data;
      const input = { challengeId: options.challengeId, response: key.assert(options.options, base) };
      familiar.jar.csrf_token = stranger.jar.csrf_token;
      assert.equal(
        (await familiar.request(path + "/passkey/verify", "POST", input)).status,
        401,
        "same account on another session is rejected"
      );
      assert.equal(
        (await stranger.request("/api/auth/login/passkey/verify", "POST", input)).status,
        401,
        "Admin proof is not a login challenge"
      );
      assert.equal((await stranger.request(path + "/passkey/verify", "POST", input)).status, 200);
      assert.equal(
        (await stranger.request(path + "/passkey/verify", "POST", input)).status,
        401,
        "challenge is single-use"
      );
      assert.equal((await stranger.request(path + "/status")).payload.data.verified, true);
      // Trust and password-only recency must not authorize privileged mutations.
      limiter.reset();
      const step = path + "/action";
      const status = async () => (await stranger.request(step + "/status")).payload.data;
      const settings = "/api/admin/security-defense/settings";
      const zalo = "/api/admin/core/zalo/pin";
      const verify = input => stranger.request(step + "/verify", "POST", { method: "passkey", ...input });
      assert.equal((await status()).recent, false);
      assert.equal((await status()).passkey, true);
      assert.equal((await status()).reauthRequired, true);
      assert.equal((await stranger.request(step + "/policy", "PUT", { required: false })).status, 403);
      assert.equal((await stranger.request(step + "/policy", "PUT", { required: "false" })).status, 400);

      assert.equal(
        (
          await stranger.request(step + "/verify", "POST", {
            currentPassword: password,
            method: "totp",
            code: "123456"
          })
        ).status,
        403
      );
      for (const [url, method] of [
        [settings, "PUT"],
        [zalo, "POST"],
        ["/api/admin/code-editor/export", "GET"],
        ["/api/admin/code-editor/tools", "POST"],
        ["/api/admin/code-editor/apply", "POST"],
        ["/api/admin/code-editor/publish", "POST"],
        ["/api/admin/security-defense/url-blocklist/rules", "POST"]
      ]) {
        const response = await stranger.request(url, method, method === "GET" ? undefined : { action: "start" });
        assert.equal(response.status, 403, url);
        assert.equal(response.payload.messageKey, "auth.reauthentication_required", url);
      }
      const accountPath = "/api/auth/reauthenticate";
      const accountPrompt = (await stranger.request(accountPath + "/passkey/options", "POST", {})).payload.data;
      const accountProof = {
        method: "passkey",
        challengeId: accountPrompt.challengeId,
        response: key.assert(accountPrompt.options, base)
      };
      assert.equal((await verify(accountProof)).status, 401);
      assert.equal((await stranger.request(accountPath, "POST", accountProof)).status, 200);
      assert.equal((await status()).recent, false, "account verification is not an Admin action proof");
      const prompt = (await stranger.request(step + "/passkey/options", "POST", {})).payload.data;
      const actionProof = { challengeId: prompt.challengeId, response: key.assert(prompt.options, base) };
      assert.equal((await stranger.request(path + "/passkey/verify", "POST", actionProof)).status, 401);
      assert.equal((await verify(actionProof)).status, 200);
      assert.equal((await verify(actionProof)).status, 401);
      assert.equal((await status()).recent, true);
      const approvedAt = (await Session.findById(stranger.sessionId)).adminActionAt;
      assert.equal((await stranger.request(settings, "PUT", { enabled: true })).status, 200);
      assert.equal((await stranger.request(zalo, "POST", {})).status, 400, "same approval reaches Zalo validation");
      assert.deepEqual((await Session.findById(stranger.sessionId)).adminActionAt, approvedAt, "fixed window");
      assert.equal((await stranger.request(step + "/policy", "PUT", { required: false })).status, 200);
      assert.equal((await status()).reauthRequired, false);
      await Session.updateOne(
        { _id: stranger.sessionId },
        { $set: { adminActionAt: null, reauthenticatedAt: null, credentialVerifiedAt: null } }
      );
      assert.equal((await status()).recent, false, "preference must not manufacture fresh proof");
      assert.equal((await status()).credentialRecent, false);
      assert.equal((await stranger.request("/api/auth/reauth-status")).payload.data.recent, false);
      assert.equal((await stranger.request("/api/auth/api-keys", "POST", { name: "denied" })).status, 403);
      const fcm = "/api/admin/core/fcm/config";
      assert.equal(
        (await stranger.request(fcm, "PUT", {})).status,
        400,
        "NotifyVN reaches normal validation without step-up"
      );
      assert.equal(
        (await stranger.request(settings, "PUT", { enabled: false })).status,
        200,
        "Off covers sensitive defense changes"
      );
      assert.equal((await stranger.request(zalo, "POST", {})).status, 400, "Off covers both Zalo auth checks");
      assert.equal(
        (await stranger.request("/api/notifications/zalo/pin", "POST", {})).payload.messageKey,
        "auth.reauthentication_required",
        "personal actions are separate"
      );
      assert.equal((await stranger.request(step + "/policy", "PUT", { required: false })).status, 200);
      assert.equal((await status()).recent, false);
      const copy = await httpClient(base, stranger.token, { deviceProof: false });
      assert.equal((await copy.request(step + "/status")).status, 403);
      assert.equal((await copy.request(zalo, "POST", {})).payload.messageKey, "admin_device.required");
      const newSession = await login(admin);
      newSession.jar[trust.cookieName(admin)] = stranger.jar[trust.cookieName(admin)];
      assert.equal((await newSession.request(path + "/status")).payload.data.verified, true);
      assert.equal((await newSession.request(step + "/status")).payload.data.reauthRequired, true);
      assert.equal((await stranger.request(step + "/policy", "PUT", { required: true })).status, 200);
      assert.equal((await status()).reauthRequired, true);
      assert.equal((await stranger.request(fcm, "PUT", {})).payload.messageKey, "auth.reauthentication_required");
      assert.equal((await stranger.request(zalo, "POST", {})).payload.messageKey, "auth.reauthentication_required");

      await Session.updateOne(
        { _id: stranger.sessionId },
        { $set: { adminActionAt: new Date(Date.now() - 300000), reauthenticatedAt: new Date() } }
      );
      assert.equal((await status()).recent, false);
      assert.equal((await stranger.request(settings, "PUT", { enabled: false })).status, 403);
      assert.equal((await stranger.request(path + "/status")).payload.data.verified, true);
      await require("../../services/accountControl").revokeSessions(admin._id, stranger.sessionId);
      assert.equal((await Session.findById(stranger.sessionId)).adminActionAt, null);
      assert.equal((await Session.findById(stranger.sessionId)).adminReauthRequired, true);
      assert.equal((await stranger.request("/api/auth/reauth-status")).payload.data.recent, false);
      assert.equal(
        (await stranger.request(path + "/status")).payload.data.verified,
        false,
        "security changes revoke trust even for retained session"
      );
      assert.equal((await stranger.request("/api/admin/core/tracing/overview")).status, 403);
      limiter.reset();
      const secret = require("../../services/totp").generateSecret();
      await User.updateOne(
        { _id: other._id },
        {
          $set: {
            "settings.f2a.active": true,
            "settings.f2a.secret": require("../../services/secretCrypto").encrypt(secret)
          }
        }
      );
      const twoFactor = await login(await User.findById(other._id));
      assert.equal(
        (await twoFactor.request(path + "/password", "POST", { currentPassword: password })).status,
        400,
        "2FA cannot be omitted"
      );
      const code = require("../../services/totp").totpAt(secret, Date.now());
      assert.equal(
        (await twoFactor.request(path + "/password", "POST", { currentPassword: password, code })).status,
        200,
        "password plus real TOTP verifies device"
      );
      limiter.reset();
      const approve = code =>
        twoFactor.request(path + "/action/verify", "POST", { method: "totp", currentPassword: password, code });
      assert.equal((await approve(code)).status, 400, "the entry TOTP cannot be reused");
      const freshCode = require("../../services/totp").totpAt(secret, Date.now() + 30000);
      assert.equal((await approve(freshCode)).status, 200);
      assert.equal((await twoFactor.request(path + "/action/status")).payload.data.recent, true);
      const originalReauthenticate = auth.reauthenticate;
      auth.reauthenticate = async (...args) => {
        const user = await originalReauthenticate(...args);
        await trust.revokeAll(user._id);
        return user;
      };
      try {
        assert.equal(
          (await stranger.request(path + "/password", "POST", { currentPassword: password })).status,
          403,
          "in-flight password verification cannot restore concurrently revoked trust"
        );
        assert.equal(await Device.countDocuments({ user: admin._id, revokedAt: null }), 0);
      } finally {
        auth.reauthenticate = originalReauthenticate;
      }
      limiter.reset();
      for (let i = 0; i < 31; i++) {
        const response = await fetch(base + path + "/password", {
          method: "POST",
          headers: {
            authorization: "Bearer " + stranger.token,
            "content-type": "application/json",
            "x-forwarded-for": "203.0.113." + (i + 1)
          },
          body: "{}"
        });
        assert.equal(
          response.status,
          i < 30 ? 400 : 429,
          "verification budget belongs to the account across IP changes"
        );
        await response.arrayBuffer();
      }
      const independent = await fetch(base + path + "/password", {
        method: "POST",
        headers: { authorization: "Bearer " + twoFactor.token, "content-type": "application/json" },
        body: "{}"
      });
      assert.equal(independent.status, 400, "one account cannot consume another account's verification budget");
      await independent.arrayBuffer();
      // Cursor includes _id so equal timestamps cannot drop alerts between pages.
      const time = new Date();
      const fixtures = await Log.insertMany(
        Array.from({ length: 25 }, (_, i) => ({
          level: "warn",
          message: "tracing.slow_api",
          time,
          details: { durationMs: 500 + i }
        }))
      );
      const ids = [];
      let cursor;
      do {
        const page = await monitor.alerts({ limit: 10, cursor });
        ids.push(...page.items.map(row => row.id));
        cursor = page.cursor;
      } while (cursor);
      // Other API calls may also cross the slow-request threshold on a busy runner.
      assert.equal(new Set(ids).size, ids.length);
      const expected = fixtures.map(row => String(row._id)).reverse();
      assert.deepEqual(
        ids.filter(id => expected.includes(id)),
        expected
      );
    } finally {
      for (const socket of sockets) socket.ws.close();
      realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      process.env.APP_URL = previousUrl;
    }
  }
);
