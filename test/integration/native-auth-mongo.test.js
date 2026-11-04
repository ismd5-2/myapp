const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const services = require("../../services");
const Ticket = require("../../models/NativeCaptcha");
const User = require("../../models/User");
const rateLimit = require("../../middleware/rateLimit");

test("native CAPTCHA proof handoff and maintenance auth on disposable Mongo", { timeout: 120000 }, async t => {
  assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_native_a2" });
  await mongoose.connection.dropDatabase();
  await Ticket.init();
  const oldFetch = global.fetch;
  const server = createApp().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const configs = {
    setup_completed: true,
    analytics_enabled: false,
    site_url: base,
    single_login_session: false,
    login_captcha_enabled: true,
    login_captcha_provider: "recaptcha_v3",
    login_captcha_site_key: "fixture-site",
    login_captcha_secret: "fixture-secret"
  };
  globalThis.configs = Object.freeze(configs);
  let checked = 0;
  global.fetch = async (url, options) => {
    if (String(url) === "https://www.google.com/recaptcha/api/siteverify") {
      checked++;
      const token = new URLSearchParams(options.body).get("response");
      return new Response(
        JSON.stringify({
          success: token === "valid",
          hostname: token === "wrong-host" ? "evil.invalid" : "127.0.0.1",
          action: "register",
          score: 0.9,
          challenge_ts: new Date().toISOString()
        }),
        { headers: { "content-type": "application/json" } }
      );
    }
    if (String(url) === "https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      checked++;
      const token = new URLSearchParams(options.body).get("response");
      return new Response(
        JSON.stringify({
          success: token === "valid",
          hostname: "127.0.0.1",
          action: "register",
          challenge_ts: new Date().toISOString()
        }),
        { headers: { "content-type": "application/json" } }
      );
    }
    return oldFetch(url, options);
  };
  const password = "fixture-password-long";
  try {
    const hash = await bcrypt.hash(password, 8);
    await User.create([
      {
        name: "Admin",
        email: "admin-native@example.invalid",
        role: "admin",
        passwordHash: hash,
        settings: { loginAlerts: false }
      },
      { name: "User", email: "user-native@example.invalid", passwordHash: hash, settings: { loginAlerts: false } }
    ]);
    async function client() {
      const jar = {};
      async function request(path, body, options = {}) {
        const response = await oldFetch(base + path, {
          method: body ? "POST" : "GET",
          headers: {
            "content-type": "application/json",
            "user-agent": "QuangIT-Native/0.2 Android",
            cookie: Object.entries(jar)
              .map(([key, value]) => key + "=" + value)
              .join("; "),
            "x-csrf-token": options.badCsrf ? "invalid" : jar.csrf_token || "",
            accept: "application/json"
          },
          body: body ? JSON.stringify(body) : undefined
        });
        for (const raw of response.headers.getSetCookie()) {
          const pair = raw.split(";")[0],
            index = pair.indexOf("=");
          jar[pair.slice(0, index)] = pair.slice(index + 1);
        }
        const json = response.headers.get("content-type")?.includes("json") ? await response.json() : null;
        return { status: response.status, json, response };
      }
      await request("/api/system/csrf-token");
      return { jar, request };
    }
    const native = await client(),
      browser = await client(),
      outsider = await client();
    async function start(action = "register", email = "created-native@example.invalid") {
      rateLimit.reset();
      const proof = crypto.randomBytes(32).toString("base64url");
      const proofChallenge = crypto.createHash("sha256").update(proof, "ascii").digest("base64url");
      const result = await native.request("/api/auth/native/captcha/start", {
        action,
        identifier: email,
        proofChallenge
      });
      assert.equal(result.status, 200);
      return { id: result.json.data.id, proof };
    }
    const registration = ticket => ({
      name: "Native user",
      email: "created-native@example.invalid",
      password,
      confirmPassword: password,
      privacyConsent: true,
      nativeCaptcha: ticket
    });
    await t.test("CSRF stays mandatory and ticket creation rejects disabled CAPTCHA", async () => {
      assert.equal((await native.request("/api/auth/native/captcha/start", {}, { badCsrf: true })).status, 403);
      globalThis.configs = Object.freeze({ ...configs, login_captcha_enabled: false });
      await assert.rejects(start(), /200/);
      globalThis.configs = Object.freeze(configs);
    });
    await t.test(
      "browser cannot forge provider verification; page is no-store/no-referrer and CSP scoped",
      async () => {
        const ticket = await start();
        const page = await browser.request("/auth/native-captcha?id=" + ticket.id);
        const info = await browser.request("/api/auth/native/captcha/info", { id: ticket.id });
        assert.equal(info.status, 200);
        assert.equal(info.json.data.action, "register");
        assert.equal(JSON.stringify(info.json).includes(ticket.proof), false);
        assert.equal(page.status, 200);
        assert.equal(page.response.headers.get("referrer-policy"), "no-referrer");
        assert.equal(page.response.headers.get("cache-control"), "no-store");
        const policy = page.response.headers.get("content-security-policy");
        assert.ok(policy.includes("https://www.google.com/recaptcha/"));
        assert.ok(
          !policy
            .split(";")
            .find(item => item.trim().startsWith("script-src "))
            .includes("unsafe-inline")
        );
        assert.equal(
          (await browser.request("/api/auth/native/captcha/complete", { id: ticket.id, captchaToken: "wrong-host" }))
            .status,
          400
        );
        assert.equal((await native.request("/api/auth/register", registration(ticket))).status, 400);
        assert.equal(await User.countDocuments({ email: "created-native@example.invalid" }), 0);
      }
    );
    await t.test("proof, owner, identifier, action and expiry are bound; consume is atomic once", async () => {
      const ticket = await start();
      const raw = await Ticket.findOne({ idHash: crypto.createHash("sha256").update(ticket.id).digest("hex") }).lean();
      assert.ok(!JSON.stringify(raw).includes(ticket.proof));
      assert.ok(!JSON.stringify(raw).includes(ticket.id));
      assert.equal(
        (await browser.request("/api/auth/native/captcha/complete", { id: ticket.id, captchaToken: "valid" })).status,
        200
      );
      assert.equal(
        (await browser.request("/api/auth/native/captcha/complete", { id: ticket.id, captchaToken: "valid" })).status,
        400
      );
      assert.equal((await outsider.request("/api/auth/register", registration(ticket))).status, 400);
      assert.equal(
        (
          await native.request(
            "/api/auth/register",
            registration({ ...ticket, proof: crypto.randomBytes(32).toString("base64url") })
          )
        ).status,
        400
      );
      assert.equal(
        (await native.request("/api/auth/register", { ...registration(ticket), email: "different@example.invalid" }))
          .status,
        400
      );
      rateLimit.reset();
      const results = await Promise.all([
        native.request("/api/auth/register", registration(ticket)),
        native.request("/api/auth/register", registration(ticket))
      ]);
      assert.deepEqual(results.map(item => item.status).sort(), [201, 400]);
      assert.equal(await User.countDocuments({ email: "created-native@example.invalid" }), 1);
      assert.equal(native.jar.auth_token, undefined, "registration does not sign in");
      assert.equal((await native.request("/api/auth/register", registration(ticket))).status, 400);
      const loginTicket = await start("login");
      assert.equal(
        (await browser.request("/api/auth/native/captcha/complete", { id: loginTicket.id, captchaToken: "valid" }))
          .status,
        400,
        "provider action mismatch"
      );
      // Validate policy/expiry even if a prior legitimate provider verification existed.
      await Ticket.updateOne(
        { idHash: crypto.createHash("sha256").update(loginTicket.id).digest("hex") },
        { $set: { verifiedAt: new Date() } }
      );
      assert.equal(
        (await native.request("/api/auth/register", registration(loginTicket))).status,
        400,
        "action mismatch"
      );
      const expired = await start();
      await Ticket.updateOne(
        { idHash: crypto.createHash("sha256").update(expired.id).digest("hex") },
        { $set: { verifiedAt: new Date(), expiresAt: new Date(0) } }
      );
      assert.equal((await native.request("/api/auth/register", registration(expired))).status, 400);
      const changed = await start();
      await browser.request("/api/auth/native/captcha/complete", { id: changed.id, captchaToken: "valid" });
      globalThis.configs = Object.freeze({ ...configs, login_captcha_min_score: 0.8 });
      assert.equal(
        (await native.request("/api/auth/register", registration(changed))).status,
        400,
        "configuration changes invalidate old tickets"
      );
      globalThis.configs = Object.freeze(configs);
    });

    if (process.env.NATIVE_CAPTCHA_BROWSER === "1") {
      await t.test("Chromium handoff: three providers, vi/en, light/dark at phone width", async () => {
        const puppeteer = require("puppeteer-core");
        const chrome = await puppeteer.launch({
          executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
          headless: true,
          args: ["--no-sandbox", "--disable-dev-shm-usage", "--renderer-process-limit=1", "--disable-gpu"]
        });
        try {
          for (const provider of ["recaptcha_v2", "recaptcha_v3", "turnstile"]) {
            globalThis.configs = Object.freeze({
              ...configs,
              login_captcha_provider: provider,
              login_captcha_v2_site_key: "fixture-v2-site",
              login_captcha_v2_secret: "fixture-v2-secret",
              login_captcha_turnstile_site_key: "fixture-turnstile-site",
              login_captcha_turnstile_secret: "fixture-turnstile-secret"
            });
            for (const theme of ["light", "dark"])
              for (const lang of ["vi", "en"]) {
                const email = "browser-" + provider + "-" + theme + "-" + lang + "@example.invalid";
                const ticket = await start("register", email);
                const context = await chrome.createBrowserContext();
                try {
                  const page = await context.newPage();
                  await page.setViewport({ width: 390, height: 844 });
                  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
                  await context.setCookie({ name: "lang", value: lang, url: base });
                  await page.setRequestInterception(true);
                  page.on("request", request => {
                    if (
                      request.url().startsWith("https://www.google.com/recaptcha/api.js") ||
                      request.url().startsWith("https://challenges.cloudflare.com/turnstile/v0/api.js")
                    )
                      request.respond({
                        contentType: "application/javascript",
                        body: 'window.grecaptcha={ready:cb=>cb(),execute:async()=>"valid",render:(_el,options)=>{document.body.dataset.captchaTheme=options.theme;return 1;},getResponse:()=>"valid",reset:()=>{}};window.turnstile={render:()=>1,getResponse:()=>"valid",reset:()=>{}};'
                      });
                    else request.continue();
                  });
                  const errors = [];
                  page.on("pageerror", error => errors.push(error.message));
                  page.on("console", message => {
                    if (message.type() === "error" && /Content Security Policy|Refused to/.test(message.text()))
                      errors.push(message.text());
                  });
                  await page.goto(base + "/auth/native-captcha?id=" + ticket.id + "&admin=1", {
                    waitUntil: "networkidle0"
                  });
                  assert.equal(new URL(page.url()).search, "", "ticket removed from history before provider loads");
                  assert.equal(await page.$eval("html", element => element.dataset.bsTheme), theme);
                  if (provider === "recaptcha_v2")
                    assert.equal(await page.$eval("body", element => element.dataset.captchaTheme), theme);
                  await page.waitForFunction(() => !document.getElementById("native-captcha-submit").disabled);
                  await page.click("#native-captcha-submit");
                  await page.waitForFunction(
                    () => document.getElementById("native-captcha-state").textContent.length > 0
                  );
                  const text = await page.$eval("#native-captcha-state", element => element.textContent);
                  assert.ok(text.includes(lang === "vi" ? "Đã xác minh" : "Verified"), text);
                  assert.equal(
                    (await context.cookies()).some(cookie => cookie.name === "auth_token"),
                    false
                  );
                  assert.deepEqual(errors, []);
                  await page.screenshot({
                    path:
                      (process.env.NATIVE_CAPTCHA_EVIDENCE || "/tmp") +
                      "/captcha-" +
                      provider +
                      "-" +
                      lang +
                      "-" +
                      theme +
                      ".png",
                    fullPage: true
                  });
                  const registered = await native.request("/api/auth/register", { ...registration(ticket), email });
                  assert.equal(registered.status, 201);
                  assert.equal(
                    (await native.request("/api/auth/register", { ...registration(ticket), email })).status,
                    400
                  );
                } finally {
                  await context.close();
                }
              }
          }
        } finally {
          globalThis.configs = Object.freeze(configs);
          await chrome.close();
        }
      });
    }
    await t.test("explicit admin lane preserves role checks and blocks registration during maintenance", async () => {
      rateLimit.reset();
      const signedUser = await client();
      assert.equal(
        (await signedUser.request("/api/auth/login", { identifier: "user-native@example.invalid", password })).status,
        200
      );
      globalThis.configs = Object.freeze({ ...configs, maintenance: true, login_captcha_enabled: false });
      assert.equal((await signedUser.request("/api/auth/native/admin-entry", {})).status, 200);
      assert.equal((await signedUser.request("/api/auth/me")).status, 403);
      assert.equal((await signedUser.request("/api/admin")).status, 503);
      const admin = await client();
      assert.equal((await admin.request("/api/auth/native/admin-entry", {})).status, 200);
      assert.equal(admin.jar.maintenance_admin, "1");
      const browserLane = await client();
      const challengePage = await browserLane.request("/auth/native-captcha?admin=1");
      assert.equal(challengePage.status, 200);
      assert.equal(browserLane.jar.maintenance_admin, "1");
      assert.equal((await admin.request("/api/auth/login/methods")).status, 200);
      assert.equal((await admin.request("/api/auth/register", registration(null))).status, 503);
      assert.equal(
        (await admin.request("/api/auth/login", { identifier: "user-native@example.invalid", password })).status,
        403
      );
      assert.equal(
        (await admin.request("/api/auth/login", { identifier: "admin-native@example.invalid", password })).status,
        200
      );
      assert.equal((await admin.request("/api/auth/me")).status, 200);
      assert.ok(admin.jar.auth_token);
    });
    assert.ok(checked >= 4, "existing provider verifier actually called");
  } finally {
    global.fetch = oldFetch;
    if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    rateLimit.reset();
  }
});
