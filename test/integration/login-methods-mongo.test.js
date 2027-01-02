const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const LoginFlow = require("../../models/LoginFlow");
const LoginAttempt = require("../../models/LoginAttempt");
const SocialIdentity = require("../../models/SocialIdentity");
const AuthSession = require("../../models/AuthSession");
const rateLimit = require("../../middleware/rateLimit");

test("social login, Telegram passwordless OTP and server-side CAPTCHA policies", { timeout: 120000 }, async t => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_login_methods" });
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.init(),
    Config.init(),
    LoginFlow.init(),
    LoginAttempt.init(),
    SocialIdentity.init(),
    AuthSession.init()
  ]);
  const priorUrl = process.env.APP_URL;
  const originalFetch = global.fetch;
  const server = createApp().listen(0, "127.0.0.1");
  let registeredUrl = "",
    registrations = 0;
  const sent = [],
    usedCaptcha = new Set();
  let googleAudience = "fixture-google-client",
    googleExpires = 300,
    googleBadSignature = false;
  let googlePayload = {},
    facebookProfile = {},
    googleNonce = "",
    googleSubject = "google-subject";
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const alternateKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "fixture-key", alg: "RS256", use: "sig" };
  const response = data => new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });
  let base;
  global.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value === "https://www.google.com/recaptcha/api/siteverify") {
      const token = new URLSearchParams(options.body).get("response");
      const valid = token.startsWith("valid-") && !usedCaptcha.has(token);
      usedCaptcha.add(token);
      const action = token.startsWith("valid-register")
        ? "register"
        : token.startsWith("valid-telegram_login")
          ? "telegram_login"
          : "login";
      return response({
        success: valid,
        hostname: token.includes("wrong-host") ? "evil.invalid" : "127.0.0.1",
        challenge_ts: new Date(token.includes("expired") ? Date.now() - 180000 : Date.now()).toISOString(),
        action: token.includes("wrong-action") ? "register" : action,
        score: token === "valid-low-score" ? 0.2 : 0.9
      });
    }
    if (value === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      const token = new URLSearchParams(options.body).get("response") || "";
      const action = token.includes("telegram_login")
        ? "telegram_login"
        : token.includes("register")
          ? "register"
          : "login";
      return response({
        success: token.startsWith("valid-turnstile-"),
        hostname: token.includes("wrong-host") ? "evil.invalid" : "127.0.0.1",
        challenge_ts: new Date(token.includes("expired") ? Date.now() - 6 * 60000 : Date.now()).toISOString(),
        action: token.includes("wrong-action") ? "register" : action
      });
    }
    if (value === "https://oauth2.googleapis.com/token") {
      return response({
        id_token: jwt.sign(
          {
            sub: googleSubject,
            email: "google-new@example.invalid",
            email_verified: true,
            name: "Google user",
            nonce: googleNonce,
            ...googlePayload
          },
          googleBadSignature ? alternateKey : privateKey,
          {
            algorithm: "RS256",
            keyid: "fixture-key",
            issuer: "https://accounts.google.com",
            audience: googleAudience,
            expiresIn: googleExpires
          }
        )
      });
    }
    if (value === "https://www.googleapis.com/oauth2/v3/certs") return response({ keys: [jwk] });
    if (value.startsWith("https://graph.facebook.com/v24.0/oauth/access_token"))
      return response({ access_token: "fixture-facebook-token" });
    if (value.startsWith("https://graph.facebook.com/v24.0/debug_token"))
      return response({
        data: {
          is_valid: true,
          app_id: "fixture-facebook-app",
          user_id: facebookProfile.id,
          expires_at: Math.floor(Date.now() / 1000) + 300
        }
      });
    if (value.startsWith("https://graph.facebook.com/v24.0/me")) return response(facebookProfile);
    if (value.startsWith("https://api.telegram.org/")) {
      const body = JSON.parse(options.body);
      if (value.endsWith("/setWebhook")) registrations++;
      if (value.endsWith("/sendMessage")) sent.push(body);
      return response({
        ok: true,
        result: value.endsWith("/getMe")
          ? { id: 123456, is_bot: true, username: "Auth_fixture_bot" }
          : value.endsWith("/getWebhookInfo")
            ? { url: registeredUrl }
            : true
      });
    }
    return originalFetch(url, options);
  };
  try {
    await new Promise(resolve => server.once("listening", resolve));
    base = "http://127.0.0.1:" + server.address().port;
    process.env.APP_URL = base;
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "single_login_session", value: false, type: "boolean" },
      { key: "site_url", value: base }
    ]);
    await services.config.load();
    const password = "fixture-password-long";
    const user = await User.create({
      name: "Existing",
      email: "existing@example.invalid",
      username: "existing",
      passwordHash: await bcrypt.hash(password, 8),
      settings: { loginAlerts: false }
    });
    const admin = await User.create({
      name: "Admin",
      email: "admin@example.invalid",
      role: "admin",
      passwordHash: await bcrypt.hash(password, 8),
      settings: { loginAlerts: false }
    });
    const other = await User.create({
      name: "Other",
      email: "other@example.invalid",
      passwordHash: await bcrypt.hash(password, 8),
      settings: { loginAlerts: false }
    });
    async function client(account = null) {
      const jar = {};
      if (account)
        jar.auth_token = (await services.auth.createSession(account, { ip: "127.0.0.1", get: () => "fixture" })).token;
      const request = async (path, body, method = body === undefined ? "GET" : "POST", extra = {}) => {
        const res = await fetch(base + path, {
          method,
          redirect: "manual",
          headers: {
            cookie: Object.entries(jar)
              .map(([k, v]) => k + "=" + v)
              .join("; "),
            "x-csrf-token": jar.csrf_token || "",
            "content-type": "application/json",
            "user-agent": "fixture",
            ...extra
          },
          body: body === undefined ? undefined : JSON.stringify(body)
        });
        for (const cookie of res.headers.getSetCookie()) {
          const pair = cookie.split(";")[0],
            at = pair.indexOf("=");
          if (pair.slice(at + 1)) jar[pair.slice(0, at)] = pair.slice(at + 1);
          else delete jar[pair.slice(0, at)];
        }
        const payload = res.headers.get("content-type")?.includes("application/json") ? await res.json() : null;
        return { status: res.status, payload, location: res.headers.get("location"), headers: res.headers };
      };
      await request("/api/auth/login/methods");
      if (account?.role === "admin") {
        const verified = await request("/api/auth/admin-access/password", { currentPassword: password });
        assert.equal(verified.status, 200, "Admin fixtures explicitly verify this browser");
      }
      return { request, jar };
    }
    const owner = await client(admin),
      normal = await client(user);
    const configure = async input => {
      const r = await owner.request("/api/admin/site-settings", { loginMethods: input }, "PUT");
      assert.equal(r.status, 200, JSON.stringify(r.payload));
      return r.payload.data.loginMethods;
    };
    const startGoogle = async (c, privacyConsent = true) => {
      const result = await c.request("/api/auth/social/google/start", {
        redirect: "/profile?tab=activity",
        privacyConsent
      });
      assert.equal(result.status, 200, JSON.stringify(result.payload));
      const url = new URL(result.payload.data.url);
      googleNonce = url.searchParams.get("nonce");
      return url.searchParams.get("state");
    };
    const callbackGoogle = (c, state) =>
      c.request("/api/auth/social/google/callback?state=" + state + "&code=fixture-code");
    const waitOtp = async challenge => {
      for (let i = 0; i < 100; i++) {
        const flow = await LoginFlow.findOne({ tokenHash: services.socialLogin.hash(challenge) }).select("+codeHash");
        const code = sent
          .slice()
          .reverse()
          .find(item => /^Mã đăng nhập/.test(item.text))
          ?.text.match(/: (\d{6})/);
        if (flow && code) return code[1];
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error("OTP fixture was not delivered");
    };
    await t.test("settings grants, encrypted secrets, blank preservation and atomic validation", async () => {
      assert.equal(
        (await normal.request("/api/admin/site-settings", { loginMethods: { googleEnabled: true } }, "PUT")).status,
        403
      );
      assert.equal(
        (await owner.request("/api/admin/site-settings", { loginMethods: { googleEnabled: true } }, "PUT")).status,
        400
      );
      const s = await configure({
        googleEnabled: true,
        googleClientId: "fixture-google-client",
        googleClientSecret: "fixture-google-secret",
        facebookEnabled: true,
        facebookAppId: "fixture-facebook-app",
        facebookAppSecret: "fixture-facebook-secret",
        telegramEnabled: true,
        telegramBotToken: "123456:fixture-bot-token",
        telegramWebhookSecret: "fixture_webhook_secret_1234",
        captchaEnabled: true,
        captchaProvider: "recaptcha_v3",
        captchaSiteKey: "fixture-site-key",
        captchaSecret: "fixture-captcha-secret",
        captchaMinScore: 0.5,
        captchaV2SiteKey: "fixture-v2-site-key",
        captchaV2Secret: "fixture-v2-secret",
        captchaTurnstileSiteKey: "fixture-turnstile-site-key",
        captchaTurnstileSecret: "fixture-turnstile-secret"
      });
      assert.equal(s.googleClientSecret, "");
      assert.equal(s.googleClientSecretConfigured, true);
      for (const key of [
        "login_google_client_secret",
        "login_facebook_app_secret",
        "login_captcha_secret",
        "login_captcha_v2_secret",
        "login_captcha_turnstile_secret",
        "telegram_webhook_secret"
      ]) {
        assert.match((await Config.findOne({ key }).lean()).value, /^v1\./);
      }
      await configure({ googleClientSecret: "" });
      assert.equal(services.config.get("login_google_client_secret"), "fixture-google-secret");
      assert.equal(
        (
          await owner.request(
            "/api/admin/site-settings",
            { appName: "", loginMethods: { googleEnabled: false } },
            "PUT"
          )
        ).status,
        400
      );
      assert.equal(services.loginMethodsSettings.publicSettings().google, true);
      const publicData = await normal.request("/api/system/config");
      assert.equal(JSON.stringify(publicData.payload).includes("fixture-google-secret"), false);
      assert.equal((await normal.request("/api/admin/site-settings/telegram-webhook", {})).status, 403);
      registeredUrl = "https://example.invalid/share/telegram-bot/webhook";
      assert.equal((await owner.request("/api/admin/site-settings/telegram-webhook", {})).status, 409);
      assert.equal(registrations, 0);
      registeredUrl = "";
      assert.equal((await owner.request("/api/admin/site-settings/telegram-webhook", {})).status, 200);
      assert.equal(registrations, 1);
    });
    await t.test("CAPTCHA registration, fourth failure threshold, hostname, expiry and disabled mode", async () => {
      rateLimit.reset();
      const c = await client();
      const register = {
        name: "Fixture",
        username: "fixture_new",
        email: "fixture-new@example.invalid",
        // Registration fixture must satisfy the new policy and not contain the display name.
        password: "R3gistration-Secure-2026!",
        privacyConsent: true
      };
      assert.equal((await c.request("/api/auth/register", register)).status, 400);
      for (let i = 0; i < 4; i++)
        assert.equal((await c.request("/api/auth/login", { identifier: user.email, password: "wrong" })).status, 401);
      assert.equal(
        (await c.request("/api/auth/login/methods?identifier=" + user.email)).payload.data.captchaRequired,
        true
      );
      assert.equal((await c.request("/api/auth/login", { identifier: user.email, password })).status, 400);
      for (const captchaToken of [
        "invalid",
        "valid-wrong-host",
        "valid-expired",
        "valid-wrong-action",
        "valid-low-score"
      ]) {
        assert.equal(
          (await c.request("/api/auth/login", { identifier: user.email, password, captchaToken })).status,
          400
        );
      }
      rateLimit.reset();
      assert.equal(
        (await c.request("/api/auth/login", { identifier: user.email, password, captchaToken: "valid-login" })).status,
        200
      );
      assert.equal(
        (await c.request("/api/auth/login/methods?identifier=" + user.email)).payload.data.captchaRequired,
        false
      );
      assert.equal(
        (await c.request("/api/auth/register", { ...register, captchaToken: "valid-register" })).status,
        201
      );
      assert.equal(
        (
          await c.request("/api/auth/register", {
            ...register,
            email: "second@example.invalid",
            username: "second",
            captchaToken: "valid-register"
          })
        ).status,
        400
      );
      await configure({ captchaEnabled: false });
      rateLimit.reset();
      assert.equal((await c.request("/api/auth/login", { identifier: user.email, password })).status, 200);
    });
    await t.test("reCAPTCHA v2 and Turnstile use their own keys and provider validation", async () => {
      const req = { ip: "127.0.0.1" };
      await configure({ captchaEnabled: true, captchaProvider: "recaptcha_v2" });
      assert.equal(services.loginMethodsSettings.publicSettings().captchaProvider, "recaptcha_v2");
      await services.loginCaptcha.verify("valid-v2", req, "register");
      await assert.rejects(() => services.loginCaptcha.verify("valid-expired", req, "register"));

      await configure({ captchaProvider: "turnstile" });
      assert.equal(services.loginMethodsSettings.publicSettings().captchaProvider, "turnstile");
      await services.loginCaptcha.verify("valid-turnstile-register", req, "register");
      await assert.rejects(() => services.loginCaptcha.verify("valid-turnstile-wrong-host-register", req, "register"));
      await assert.rejects(() => services.loginCaptcha.verify("valid-turnstile-expired-register", req, "register"));

      await configure({ captchaProvider: "recaptcha_v3" });
      assert.equal(services.loginMethodsSettings.publicSettings().captchaProvider, "recaptcha_v3");
    });
    await t.test("account linking requires fresh authentication and exposes usable credential metadata", async () => {
      rateLimit.reset();
      const account = await User.create({
        name: "Reauthentication",
        email: "reauth@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      const c = await client(account);
      const session = await AuthSession.findOne({ tokenHash: services.socialLogin.hash(c.jar.auth_token) });
      let status = await c.request("/api/auth/reauth-status");
      assert.equal(status.status, 200);
      assert.equal(status.headers.get("cache-control"), "no-store");
      assert.deepEqual(status.payload.data, {
        recent: true,
        passkey: false,
        passwordAvailable: true,
        twoFactorRequired: false
      });
      const staleAt = new Date(Date.now() - 6 * 60000);
      await AuthSession.updateOne({ _id: session._id }, { $set: { reauthenticatedAt: staleAt } });
      status = await c.request("/api/auth/reauth-status");
      assert.equal(status.payload.data.recent, false);
      for (const provider of ["google", "facebook", "telegram"]) {
        const path = provider === "telegram" ? "/api/auth/telegram" : "/api/auth/social/" + provider;
        for (const [url, method] of [
          [path + "/link", "POST"],
          [path, "DELETE"]
        ]) {
          const rejected = await c.request(url, method === "POST" ? {} : undefined, method);
          assert.equal(rejected.status, 403, url);
          assert.equal(rejected.payload.messageKey, "auth.reauthentication_required");
        }
      }
      assert.equal(await LoginFlow.countDocuments({ user: account._id }), 0);
      const invalid = await c.request("/api/auth/reauthenticate", { currentPassword: "incorrect-password" });
      assert.equal(invalid.status, 400);
      assert.equal(invalid.payload.messageKey, "auth.current_password_invalid");
      assert.equal((await AuthSession.findById(session._id)).reauthenticatedAt.getTime(), staleAt.getTime());
      const verified = await c.request("/api/auth/reauthenticate", { currentPassword: password });
      assert.equal(verified.status, 200);
      assert.equal(verified.headers.get("cache-control"), "no-store");
      const refreshed = await AuthSession.findById(session._id);
      assert.equal(
        new Date(verified.payload.data.expiresAt).getTime(),
        refreshed.reauthenticatedAt.getTime() + 5 * 60000
      );
      assert.equal((await c.request("/api/auth/reauth-status")).payload.data.recent, true);
      for (const provider of ["google", "facebook", "telegram"]) {
        const path = provider === "telegram" ? "/api/auth/telegram/link" : "/api/auth/social/" + provider + "/link";
        assert.equal((await c.request(path, {})).status, 200, path);
      }
      assert.equal(await LoginFlow.countDocuments({ user: account._id }), 3);
      await User.updateOne({ _id: account._id }, { $set: { passwordSet: false } });
      assert.equal((await c.request("/api/auth/reauth-status")).payload.data.passwordAvailable, false);
      await User.updateOne({ _id: account._id }, { $set: { passwordSet: true } });
      assert.equal((await c.request("/api/auth/reauth-status")).payload.data.passwordAvailable, true);
    });
    await t.test("reauthentication preserves TOTP and single-use recovery codes", async () => {
      rateLimit.reset();
      const secret = services.totp.generateSecret();
      const recovery = "A1B2-C3D4-E5F6";
      const account = await User.create({
        name: "Reauthentication two factor",
        email: "reauth-2fa@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: {
          loginAlerts: false,
          f2a: {
            active: true,
            secret: require("../../services/secretCrypto").encrypt(secret),
            recoveryCodeHashes: [services.socialLogin.hash(recovery.replaceAll("-", ""))]
          }
        }
      });
      const c = await client(account);
      const session = await AuthSession.findOne({ tokenHash: services.socialLogin.hash(c.jar.auth_token) });
      const staleAt = new Date(Date.now() - 6 * 60000);
      const expireRecentAuth = () =>
        AuthSession.updateOne({ _id: session._id }, { $set: { reauthenticatedAt: staleAt } });
      await expireRecentAuth();
      assert.deepEqual((await c.request("/api/auth/reauth-status")).payload.data, {
        recent: false,
        passkey: false,
        passwordAvailable: true,
        twoFactorRequired: true
      });
      for (const code of [undefined, "invalid-code"]) {
        const rejected = await c.request("/api/auth/reauthenticate", { currentPassword: password, code });
        assert.equal(rejected.status, 400);
        assert.equal(rejected.payload.messageKey, "auth.two_factor_invalid");
        assert.equal((await AuthSession.findById(session._id)).reauthenticatedAt.getTime(), staleAt.getTime());
      }
      const code = services.totp.totpAt(secret, Date.now());
      assert.equal((await c.request("/api/auth/reauthenticate", { currentPassword: password, code })).status, 200);
      await expireRecentAuth();
      assert.equal((await c.request("/api/auth/reauthenticate", { currentPassword: password, code })).status, 400);
      assert.equal(
        (await c.request("/api/auth/reauthenticate", { currentPassword: password, code: recovery })).status,
        200
      );
      await expireRecentAuth();
      assert.equal(
        (await c.request("/api/auth/reauthenticate", { currentPassword: password, code: recovery })).status,
        400
      );
      assert.equal((await c.request("/api/auth/reauth-status")).payload.data.recent, false);
    });
    await t.test("reauthentication cannot revive an invalidated session during password verification", async () => {
      rateLimit.reset();
      const account = await User.create({
        name: "Reauthentication race",
        email: "reauth-race@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      const originalReauthenticate = services.auth.reauthenticate;
      try {
        for (const kind of ["revoked", "expired", "removed", "other-owner"]) {
          const c = await client(account);
          const session = await AuthSession.findOne({ tokenHash: services.socialLogin.hash(c.jar.auth_token) });
          const staleAt = new Date(Date.now() - 6 * 60000);
          await AuthSession.updateOne({ _id: session._id }, { $set: { reauthenticatedAt: staleAt } });
          services.auth.reauthenticate = async (...args) => {
            const verified = await originalReauthenticate(...args);
            if (kind === "removed") await AuthSession.deleteOne({ _id: session._id });
            else
              await AuthSession.updateOne(
                { _id: session._id },
                {
                  $set:
                    kind === "revoked"
                      ? { revokedAt: new Date() }
                      : kind === "expired"
                        ? { expiresAt: new Date(0) }
                        : { user: other._id }
                }
              );
            return verified;
          };
          const result = await c.request("/api/auth/reauthenticate", { currentPassword: password });
          assert.equal(result.status, 401, kind);
          assert.equal(result.payload.messageKey, "errors.invalid_token", kind);
          const unchanged = await AuthSession.findById(session._id);
          if (unchanged) assert.equal(unchanged.reauthenticatedAt.getTime(), staleAt.getTime(), kind);
          assert.equal((await c.request("/api/auth/reauth-status")).status, 401, kind);
        }
      } finally {
        services.auth.reauthenticate = originalReauthenticate;
      }
    });
    await t.test("Google signature/nonce validation, browser state, safe redirect and single use", async () => {
      rateLimit.reset();
      const c = await client(),
        foreign = await client();
      let state = await startGoogle(c);
      assert.match((await callbackGoogle(foreign, state)).location, /socialError/);
      googlePayload = { nonce: "wrong" };
      assert.match((await callbackGoogle(c, state)).location, /socialError/);
      googlePayload = { email_verified: false };
      state = await startGoogle(c);
      assert.match((await callbackGoogle(c, state)).location, /socialError/);
      googlePayload = {};
      state = await startGoogle(c);
      assert.equal((await callbackGoogle(c, state)).location, "/auth/login?social=1");
      const result = await c.request("/api/auth/social/complete", {});
      assert.equal(result.status, 200);
      assert.equal(result.payload.data.user.role, "user");
      assert.equal(result.payload.data.redirect, "/profile?tab=activity");
      assert.equal(result.payload.data.user.emailVerification.verified, true);
      assert.ok(c.jar.auth_token);
      assert.equal((await c.request("/api/auth/social/complete", {})).status, 401);
      assert.match((await callbackGoogle(c, state)).location, /socialError/);
      assert.equal(services.socialLogin.safeRedirect("//evil.invalid"), "/");
      assert.equal(services.socialLogin.safeRedirect("/\\evil.invalid"), "/");
    });
    await t.test("existing email requires explicit linking; provider ownership and Facebook identity", async () => {
      rateLimit.reset();
      const c = await client();
      googleSubject = "another-google-subject";
      googlePayload = { email: user.email };
      let state = await startGoogle(c);
      assert.match((await callbackGoogle(c, state)).location, /link_required/);
      assert.equal(await SocialIdentity.countDocuments({ user: user._id }), 0);
      const linked = await normal.request("/api/auth/social/google/link", {});
      assert.equal(linked.status, 200);
      const linkUrl = new URL(linked.payload.data.url);
      googleNonce = linkUrl.searchParams.get("nonce");
      assert.equal(
        (await callbackGoogle(normal, linkUrl.searchParams.get("state"))).location,
        "/profile?tab=security&linked=1"
      );
      assert.equal((await normal.request("/api/auth/social")).payload.data.items[0].provider, "google");
      const peer = await client(other);
      const duplicate = await peer.request("/api/auth/social/google/link", {});
      const dupUrl = new URL(duplicate.payload.data.url);
      googleNonce = dupUrl.searchParams.get("nonce");
      assert.match((await callbackGoogle(peer, dupUrl.searchParams.get("state"))).location, /socialError/);
      assert.equal(await SocialIdentity.countDocuments({ user: other._id }), 0);
      facebookProfile = { id: "facebook-subject", name: "Facebook user", email: "facebook@example.invalid" };
      const fb = await c.request("/api/auth/social/facebook/start", { privacyConsent: true });
      const fbState = new URL(fb.payload.data.url).searchParams.get("state");
      assert.equal(
        (await c.request("/api/auth/social/facebook/callback?state=" + fbState + "&code=fixture")).location,
        "/auth/login?social=1"
      );
      assert.equal((await c.request("/api/auth/social/complete", {})).status, 200);
      assert.equal((await normal.request("/api/auth/social/google", undefined, "DELETE")).status, 200);
      assert.equal(await SocialIdentity.countDocuments({ user: user._id }), 0);
      await configure({ googleEnabled: false });
      assert.equal((await c.request("/api/auth/social/google/start", {})).status, 403);
      await configure({ googleEnabled: true });
    });
    await t.test("Telegram private linking, webhook authentication, replay and cross-account isolation", async () => {
      rateLimit.reset();
      const link = await normal.request("/api/auth/telegram/link", {});
      assert.equal(link.status, 200);
      const token = new URL(link.payload.data.url).searchParams.get("start");
      const update = {
        message: {
          text: "/start " + token,
          chat: { id: 123456, type: "private" },
          from: { id: 123456, username: "fixture" }
        }
      };
      const path = "/api/integrations/telegram/webhook/fixture_webhook_secret_1234";
      assert.equal((await owner.request(path, update)).status, 404);
      assert.equal(
        (
          await owner.request(path, { message: { ...update.message, chat: { id: 123456, type: "group" } } }, "POST", {
            "x-telegram-bot-api-secret-token": "fixture_webhook_secret_1234"
          })
        ).status,
        200
      );
      assert.equal((await normal.request("/api/auth/telegram")).payload.data.linked, false);
      assert.equal(
        (
          await owner.request(path, update, "POST", {
            "x-telegram-bot-api-secret-token": "fixture_webhook_secret_1234"
          })
        ).status,
        200
      );
      const status = (await normal.request("/api/auth/telegram")).payload.data;
      assert.equal(status.linked, true);
      assert.equal(status.username, "fixture");
      assert.equal(Object.hasOwn(status, "chatId"), false);
      assert.equal(
        (
          await owner.request(path, update, "POST", {
            "x-telegram-bot-api-secret-token": "fixture_webhook_secret_1234"
          })
        ).status,
        200
      );
      const peer = await client(other),
        second = await peer.request("/api/auth/telegram/link", {});
      const otherToken = new URL(second.payload.data.url).searchParams.get("start");
      await owner.request(path, { message: { ...update.message, text: "/start " + otherToken } }, "POST", {
        "x-telegram-bot-api-secret-token": "fixture_webhook_secret_1234"
      });
      assert.equal((await peer.request("/api/auth/telegram")).payload.data.linked, false);
    });
    await t.test("Telegram OTP has no password, is browser-bound, one-use and quota limited", async () => {
      rateLimit.reset();
      sent.length = 0;
      const c = await client(),
        foreign = await client();
      const request = await c.request("/api/auth/login/telegram/request", { identifier: user.email });
      assert.equal(request.status, 200);
      assert.equal(Object.hasOwn(c.jar, "auth_token"), false);
      const { challenge } = request.payload.data,
        code = await waitOtp(challenge);
      const stored = await LoginFlow.findOne({ tokenHash: services.socialLogin.hash(challenge) })
        .select("+codeHash")
        .lean();
      assert.notEqual(stored.codeHash, code);
      assert.equal((await foreign.request("/api/auth/login/telegram/verify", { challenge, code })).status, 401);
      assert.equal((await c.request("/api/auth/login/telegram/verify", { challenge, code: "000000" })).status, 401);
      const results = await Promise.all([
        c.request("/api/auth/login/telegram/verify", { challenge, code }),
        c.request("/api/auth/login/telegram/verify", { challenge, code })
      ]);
      assert.deepEqual(results.map(x => x.status).sort(), [200, 401]);
      assert.equal((await c.request("/api/auth/login/telegram/verify", { challenge, code })).status, 401);
      assert.ok(c.jar.auth_token);
      for (let i = 0; i < 2; i++)
        assert.equal((await c.request("/api/auth/login/telegram/request", { identifier: user.email })).status, 200);
      assert.equal((await c.request("/api/auth/login/telegram/request", { identifier: user.email })).status, 429);
      const absent = await foreign.request("/api/auth/login/telegram/request", {
        identifier: "absent@example.invalid"
      });
      assert.equal(absent.status, 200);
      assert.deepEqual(Object.keys(absent.payload.data).sort(), Object.keys(request.payload.data).sort());
    });
    await t.test("OTP preserves TOTP and rejects expired, disabled and unlinked flows", async () => {
      rateLimit.reset();
      sent.length = 0;
      const secret = services.totp.generateSecret();
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            "emailVerification.verified": true,
            "settings.f2a.active": true,
            "settings.f2a.secret": require("../../services/secretCrypto").encrypt(secret)
          }
        }
      );
      services.user.remove(String(user._id));
      const c = await client();
      let request = await c.request("/api/auth/login/telegram/request", { identifier: user.email });
      let challenge = request.payload.data.challenge,
        code = await waitOtp(challenge);
      const redirect = "/support/tickets";
      let verified = await c.request("/api/auth/login/telegram/verify", { challenge, code, redirect });
      assert.equal(verified.status, 200);
      assert.equal(verified.payload.data.redirect, redirect);
      assert.equal(verified.payload.data.requiresTwoFactor, true);
      assert.equal(Object.hasOwn(c.jar, "auth_token"), false);
      const foreign = await client();
      const totp = services.totp.totpAt(secret, Date.now());
      assert.equal(
        (await foreign.request("/api/auth/login/2fa", { challenge: verified.payload.data.challenge, code: totp }))
          .status,
        401
      );
      const completed = await c.request("/api/auth/login/2fa", {
        challenge: verified.payload.data.challenge,
        code: totp,
        redirect
      });
      assert.equal(completed.status, 200);
      assert.equal(completed.payload.data.redirect, redirect);
      sent.length = 0;
      request = await c.request("/api/auth/login/telegram/request", { identifier: user.email });
      challenge = request.payload.data.challenge;
      code = await waitOtp(challenge);
      await LoginFlow.updateOne(
        { tokenHash: services.socialLogin.hash(challenge) },
        { $set: { expiresAt: new Date(0) } }
      );
      assert.equal((await c.request("/api/auth/login/telegram/verify", { challenge, code })).status, 401);
      await configure({ telegramEnabled: false });
      assert.equal((await c.request("/api/auth/login/telegram/request", { identifier: user.email })).status, 403);
      await configure({ telegramEnabled: true });
      await services.telegramLogin.unlink(user._id, { user, ip: "127.0.0.1", get: () => "" });
      assert.equal((await normal.request("/api/auth/telegram")).payload.data.linked, false);
    });

    await t.test("invalid Google claims/signature and provider config changes fail closed", async () => {
      rateLimit.reset();
      const c = await client();
      googlePayload = {};
      googleSubject = "claim-test-subject";
      for (const kind of ["audience", "expiry", "signature"]) {
        googleAudience = kind === "audience" ? "another-client" : "fixture-google-client";
        googleExpires = kind === "expiry" ? -10 : 300;
        googleBadSignature = kind === "signature";
        const state = await startGoogle(c);
        assert.match((await callbackGoogle(c, state)).location, /socialError/);
        assert.equal(Object.hasOwn(c.jar, "auth_token"), false);
      }
      googleAudience = "fixture-google-client";
      googleExpires = 300;
      googleBadSignature = false;
      const state = await startGoogle(c);
      await configure({ googleClientSecret: "replacement-fixture-secret" });
      assert.match((await callbackGoogle(c, state)).location, /socialError/);
      await configure({ googleClientSecret: "fixture-google-secret" });
    });
    await t.test("OTP wrong-code quota and changed credential reject a pending login", async () => {
      rateLimit.reset();
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            "telegram.chatId": "123456",
            "telegram.linkedAt": new Date(),
            "settings.f2a.active": false
          }
        }
      );
      const request = { cookies: { csrf_token: "quota-browser" }, ip: "127.0.0.1" };
      let item = services.telegramLogin.prepareOtp();
      sent.length = 0;
      await services.telegramLogin.deliverOtp(user.email, item.challenge, item.expiresAt, request);
      const code = sent[0].text.match(/: (\d{6})/)[1];
      for (let i = 0; i < 5; i++)
        await assert.rejects(
          services.telegramLogin.verifyOtp({ challenge: item.challenge, code: "000000" }, request),
          error => error.i18nKey === "login_methods.otp_invalid"
        );
      await assert.rejects(
        services.telegramLogin.verifyOtp({ challenge: item.challenge, code }, request),
        error => error.i18nKey === "login_methods.otp_invalid"
      );
      item = services.telegramLogin.prepareOtp();
      sent.length = 0;
      await services.telegramLogin.deliverOtp(user.email, item.challenge, item.expiresAt, request);
      const nextCode = sent[0].text.match(/: (\d{6})/)[1];
      await User.updateOne({ _id: user._id }, { $set: { passwordHash: await bcrypt.hash("replacement-password", 8) } });
      await assert.rejects(
        services.telegramLogin.verifyOtp({ challenge: item.challenge, code: nextCode }, request),
        error => error.i18nKey === "login_methods.otp_invalid"
      );
    });
    await t.test("parallel unlinks cannot remove a social-only account's last usable method", async () => {
      const socialOnly = await User.create({
        name: "Social only",
        email: "only@example.invalid",
        passwordHash: await bcrypt.hash("unused-random-fixture", 8),
        passwordSet: false,
        settings: { loginAlerts: false }
      });
      await SocialIdentity.create([
        { user: socialOnly._id, provider: "google", subject: "only-google" },
        { user: socialOnly._id, provider: "facebook", subject: "only-facebook" }
      ]);
      const context = { user: socialOnly, ip: "127.0.0.1", get: () => "" };
      const results = await Promise.allSettled(
        ["google", "facebook"].map(provider => services.socialLogin.remove(socialOnly._id, provider, context))
      );
      assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
      assert.equal(await SocialIdentity.countDocuments({ user: socialOnly._id }), 1);
      const remaining = await SocialIdentity.findOne({ user: socialOnly._id });
      await assert.rejects(
        services.socialLogin.remove(socialOnly._id, remaining.provider, context),
        error => error.i18nKey === "login_methods.last_method"
      );
      await User.updateOne({ _id: socialOnly._id }, { $set: { passwordSet: true } });
      await services.socialLogin.remove(socialOnly._id, remaining.provider, context);
      assert.equal(await SocialIdentity.countDocuments({ user: socialOnly._id }), 0);
    });
    await t.test(
      "OAuth registration needs bound consent and honors closure without blocking existing identities",
      async () => {
        rateLimit.reset();
        await services.siteSettings.update({
          registrationEnabled: true,
          loginMethods: { googleEnabled: true, captchaEnabled: false }
        });
        const c = await client();
        const originalSubject = googleSubject;
        const originalPayload = googlePayload;
        try {
          googleSubject = "policy-no-consent";
          googlePayload = { email: "policy-no-consent@example.invalid" };
          let state = await startGoogle(c, false);
          const missing = await c.request(
            "/api/auth/social/google/callback?state=" + state + "&code=fixture-code&privacyConsent=true"
          );
          assert.match(missing.location, /auth\/register\?socialError=auth.registration_consent_required/);
          assert.equal(await User.exists({ email: googlePayload.email }), null);
          assert.equal(await SocialIdentity.exists({ provider: "google", subject: googleSubject }), null);

          googleSubject = "policy-existing";
          googlePayload = { email: "policy-existing@example.invalid" };
          state = await startGoogle(c, true);
          assert.equal((await callbackGoogle(c, state)).location, "/auth/login?social=1");
          const created = await User.findOne({ email: googlePayload.email }).select("+registrationConsent").lean();
          assert.equal(created.registrationConsent.source, "google");
          assert.equal(
            created.registrationConsent.version,
            require("../../services/registrationPolicy").CONSENT_VERSION
          );
          const acceptedAt = created.registrationConsent.acceptedAt;

          googleSubject = "policy-closed";
          googlePayload = { email: "policy-closed@example.invalid" };
          state = await startGoogle(c, true);
          await services.siteSettings.update({ registrationEnabled: false });
          assert.match(
            (await callbackGoogle(c, state)).location,
            /auth\/register\?socialError=auth.registration_disabled/
          );
          assert.equal(await User.exists({ email: googlePayload.email }), null);

          googleSubject = "policy-existing";
          googlePayload = { email: "policy-existing@example.invalid" };
          state = await startGoogle(c, false);
          assert.equal((await callbackGoogle(c, state)).location, "/auth/login?social=1");
          assert.equal((await c.request("/api/auth/social/complete", {})).status, 200);
          const unchanged = await User.findById(created._id).select("+registrationConsent").lean();
          assert.deepEqual(unchanged.registrationConsent.acceptedAt, acceptedAt);
        } finally {
          googleSubject = originalSubject;
          googlePayload = originalPayload;
          await services.siteSettings.update({ registrationEnabled: true });
        }
      }
    );
  } finally {
    global.fetch = originalFetch;
    if (priorUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = priorUrl;
    if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    rateLimit.reset();
  }
});
