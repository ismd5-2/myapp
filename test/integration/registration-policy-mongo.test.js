"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const policy = require("../../services/registrationPolicy");
const limiter = require("../../middleware/rateLimit");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const { httpClient } = require("../helpers/core-client");

test(
  "registration policy: strict consent, stored receipt, Admin controls, stale forms and in-flight closure",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_registration_policy" });
    await mongoose.connection.dropDatabase();
    const previousUrl = process.env.APP_URL;
    const server = createApp().listen(0, "127.0.0.1");
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false },
        { key: "site_url", value: base }
      ]);
      await services.config.load();
      const password = "registration-policy-test-password";
      const [admin, existing] = await User.create(
        ["admin", "user"].map(role => ({
          name: role,
          username: "policy_" + role,
          email: role + "@policy.invalid",
          passwordHash: bcrypt.hashSync(password, 8),
          role,
          settings: { loginAlerts: false }
        }))
      );
      const session = await services.auth.createSession(admin, { get: () => "policy fixture", ip: "127.0.0.1" });
      const owner = await httpClient(base, session.token);
      const userSession = await services.auth.createSession(existing, { get: () => "policy fixture", ip: "127.0.0.1" });
      const ordinary = await httpClient(base, userSession.token);
      const guest = await httpClient(base);
      const input = suffix => ({
        name: "New member",
        username: "signup_" + suffix,
        email: suffix + "@policy.invalid",
        password,
        confirmPassword: password
      });
      const settingsPath = "/api/admin/site-settings";
      assert.equal((await owner.request(settingsPath)).payload.data.registrationEnabled, true);
      assert.equal((await guest.request("/api/auth/login/methods")).payload.data.registrationEnabled, true);
      assert.match((await guest.request("/auth/register")).payload, /id="kt_sign_up_form"/);

      const originalCount = await User.countDocuments();
      for (const accepted of [undefined, false, "true", "on", 1, {}, []]) {
        const result = await guest.request("/api/auth/register", "POST", {
          ...input("missing"),
          privacyConsent: accepted
        });
        assert.equal(result.status, 400, "only an explicit boolean true can grant registration consent");
      }
      assert.equal(await User.countDocuments(), originalCount);
      const started = Date.now();
      const created = await guest.request("/api/auth/register", "POST", {
        ...input("accepted"),
        privacyConsent: true,
        registrationConsent: { acceptedAt: "2000-01-01T00:00:00Z", source: "admin", version: "forged" }
      });
      assert.equal(created.status, 201, JSON.stringify(created.payload));
      const member = await User.findById(created.payload.data.user._id).select("+registrationConsent").lean();
      assert.equal(member.registrationConsent.source, "password");
      assert.equal(member.registrationConsent.version, policy.CONSENT_VERSION);
      assert.ok(member.registrationConsent.acceptedAt.getTime() >= started);
      assert.ok(member.registrationConsent.acceptedAt.getTime() <= Date.now());
      assert.equal((await User.findById(member._id).lean()).registrationConsent, undefined);
      assert.equal(created.payload.data.user.registrationConsent, undefined);

      assert.equal((await ordinary.request(settingsPath, "PUT", { registrationEnabled: false })).status, 403);
      const missingCsrf = await fetch(base + settingsPath, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          cookie: Object.entries(owner.jar)
            .map(([key, value]) => key + "=" + value)
            .join("; ")
        },
        body: JSON.stringify({ registrationEnabled: false })
      });
      assert.equal(missingCsrf.status, 403);
      await missingCsrf.arrayBuffer();

      const closed = await owner.request(settingsPath, "PUT", { registrationEnabled: false });
      assert.equal(closed.status, 200, JSON.stringify(closed.payload));
      assert.equal(closed.payload.data.registrationEnabled, false);
      assert.equal((await Config.findOne({ key: "registration_enabled" }).lean()).value, false);
      await services.config.load();
      assert.equal((await guest.request("/api/auth/login/methods")).payload.data.registrationEnabled, false);
      const beforeClosed = await User.countDocuments();
      assert.equal(
        (await guest.request("/api/auth/register", "POST", { ...input("stale"), privacyConsent: true })).status,
        403
      );
      assert.equal((await guest.request("/api/auth/register", "POST", {})).status, 403);
      assert.equal(await User.countDocuments(), beforeClosed);
      const closedPage = (await guest.request("/auth/register")).payload;
      assert.match(closedPage, /data-registration-closed/);
      assert.doesNotMatch(closedPage, /id="kt_sign_up_form"/);
      assert.doesNotMatch((await guest.request("/auth/login")).payload, /href="[^"]*\/auth\/register"/);
      assert.equal(
        (await guest.request("/api/auth/login", "POST", { identifier: existing.username, password })).status,
        200
      );

      for (const invalid of ["false", 0, null, {}, []]) {
        assert.equal((await owner.request(settingsPath, "PUT", { registrationEnabled: invalid })).status, 400);
        assert.equal(policy.enabled(), false);
      }
      assert.equal((await owner.request(settingsPath, "PUT", { registrationEnabled: true })).status, 200);
      assert.equal(
        (await guest.request("/api/auth/register", "POST", { ...input("reopened"), privacyConsent: true })).status,
        201
      );

      const originalHash = bcrypt.hash;
      bcrypt.hash = async (...args) => {
        const result = await originalHash(...args);
        await services.siteSettings.update({ registrationEnabled: false });
        return result;
      };
      try {
        await assert.rejects(
          () => services.auth.register({ ...input("race"), privacyConsent: true }),
          error => error.i18nKey === "auth.registration_disabled"
        );
        assert.equal(
          await User.exists({ email: "race@policy.invalid" }),
          null,
          "closing during password hashing prevents creation"
        );
      } finally {
        bcrypt.hash = originalHash;
        await services.siteSettings.update({ registrationEnabled: true });
      }
    } finally {
      limiter.reset();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await cluster.stop();
      await cache.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      process.env.APP_URL = previousUrl;
    }
  }
);
