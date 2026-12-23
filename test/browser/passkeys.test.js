const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");
const Passkey = require("../../models/Passkey");
const auth = require("../../services/auth");
const realtime = require("../../services/realtime");
const limiter = require("../../middleware/rateLimit");
const totp = require("../../services/totp");
const secrets = require("../../services/secretCrypto");
const vi = require("../../locales/vi.json");

test(
  "browser passkey enrollment, cancellation, login, 2FA and removal with a virtual CTAP2 authenticator",
  { timeout: 120000 },
  async t => {
    const uri = process.env.MONGO_URI || "";
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/, "Use only disposable app_ci MongoDB");
    const executablePath = process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium";
    assert.ok(fs.existsSync(executablePath), "Set PASSKEY_BROWSER_BIN to an installed Chrome/Chromium executable");
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_passkey_browser"));
    await mongoose.connection.dropDatabase();
    await Passkey.init();
    const previousUrl = process.env.APP_URL;
    const server = createApp().listen(0, "127.0.0.1");
    realtime.init(server);
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_name: "Test Application",
        site_language: "vi"
      });
      const password = "browser-passkey-test-password";
      const user = await User.create({
        name: "Browser user",
        username: "browser_passkey",
        emailVerification: { verified: true, verifiedAt: new Date() },
        email: "browser@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      browser = await puppeteer.launch({
        executablePath,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      page.setDefaultTimeout(15000);
      await page.setCookie(
        { name: "lang", value: "vi", url: base },
        { name: "qit_cookie_consent", value: "v1_necessary", url: base }
      );
      await page.setRequestInterception(true);
      const mutations = [];
      page.on("request", request => {
        if (!request.url().startsWith(base + "/")) return request.abort();
        if (request.url().includes("/api/auth/passkeys") && request.method() !== "GET") mutations.push(request.url());
        request.continue();
      });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      async function step(name, work) {
        let failure;
        await t.test(name, async () => {
          try {
            await work();
          } catch (error) {
            failure = error;
            t.diagnostic(
              JSON.stringify(
                await page
                  .evaluate(() => ({
                    path: location.pathname,
                    dialog: document.querySelector(".swal2-popup")?.textContent,
                    toasts: document.querySelector("[data-app-toasts]")?.textContent,
                    busy: document.querySelector("[data-passkey-add]")?.disabled,
                    swalVersion: window.Swal?.version
                  }))
                  .catch(() => ({ path: page.url() }))
              )
            );
            throw error;
          }
        });
        if (failure) throw failure;
      }
      const cdp = await page.createCDPSession();
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true
        }
      });
      async function dialog(text, value, cancel = false) {
        await page.waitForFunction(
          text => window.Swal?.isVisible() && document.querySelector(".swal2-html-container")?.textContent === text,
          {},
          text
        );
        if (!cancel && value !== undefined) {
          await page.waitForSelector(".swal2-popup input.swal2-input", { visible: true });
          await page.$eval(".swal2-popup input.swal2-input", input => {
            input.value = "";
          });
          await page.type(".swal2-popup input.swal2-input", value);
        }
        await respond(cancel);
      }
      async function respond(cancel = false) {
        const popup = await page.$(".swal2-popup");
        await page.evaluate(cancel => (cancel ? Swal.clickCancel() : Swal.clickConfirm()), cancel);
        await page.waitForFunction(popup => !popup.isConnected, {}, popup);
        await popup.dispose();
      }
      async function securityPage() {
        await page.goto(base + "/profile?tab=security", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-passkey-add]:not([disabled])");
      }
      async function logout() {
        await page.evaluate(async () => {
          App.socket?.disconnect();
          await App.request("/api/auth/logout", { method: "POST", body: {} });
        });

        // Background authenticated requests can receive 401 immediately after logout and navigate
        // to /auth/login themselves. Do not race that navigation with a second page.goto().
        try {
          await page.waitForFunction(() => location.pathname === "/auth/login", { timeout: 750 });
        } catch {
          try {
            await page.goto(base + "/auth/login", { waitUntil: "domcontentloaded" });
          } catch (error) {
            if (!String(error?.message || error).includes("ERR_ABORTED")) throw error;
            await page.waitForFunction(() => location.pathname === "/auth/login");
          }
        }
        await page.waitForSelector("[data-passkey-login]:not([disabled])");
      }

      await page.goto(base + "/auth/login", { waitUntil: "domcontentloaded" });
      await page.type('[name="username"]', user.username);
      await page.type('[name="password"]', password);
      await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click("#kt_sign_in_submit")]);
      await securityPage();

      await step("Cancel and Escape before enrollment send no API mutation", async () => {
        const count = mutations.length;
        await page.click("[data-passkey-add]");
        await dialog(vi.passkey.name_prompt, undefined, true);
        await page.waitForSelector("[data-passkey-add]:not([disabled])");
        await page.click("[data-passkey-add]");
        await dialog(vi.passkey.name_prompt, "My passkey");
        await dialog(vi.passkey.password_prompt, undefined, true);
        await page.waitForSelector("[data-passkey-add]:not([disabled])");
        await page.click("[data-passkey-add]");
        await page.waitForSelector(".swal2-popup", { visible: true });
        await page.keyboard.press("Escape");
        await page.waitForSelector(".swal2-container", { hidden: true });
        await page.waitForSelector("[data-passkey-add]:not([disabled])");
        assert.equal(mutations.length, count);
        assert.equal(await Passkey.countDocuments({ user: user._id }), 0);
      });

      await step("authenticator enrollment and rename update the account list", async () => {
        await page.click("[data-passkey-add]");
        await dialog(vi.passkey.name_prompt, "Laptop passkey");
        await dialog(vi.passkey.password_prompt, password);
        await page.waitForFunction(() =>
          document.querySelector("[data-passkey-list]")?.textContent.includes("Laptop passkey")
        );
        assert.equal(await Passkey.countDocuments({ user: user._id }), 1);
        const count = mutations.length;
        await page.locator("[data-passkey-list] .btn-light-primary").click();
        await dialog(vi.passkey.name_prompt, undefined, true);
        assert.equal(mutations.length, count);
        await page.locator("[data-passkey-list] .btn-light-primary").click();
        await dialog(vi.passkey.name_prompt, "Personal device");
        await page.waitForFunction(() =>
          document.querySelector("[data-passkey-list]")?.textContent.includes("Personal device")
        );
      });

      await step("switching account tabs releases socket listeners and remounts exactly once", async () => {
        assert.equal(await page.evaluate(() => App.socket.listeners("account:passkeys").length), 1);
        await page.click('[data-account-tab="profile"]');
        await page.waitForFunction(() => !document.querySelector("[data-passkeys]"));
        await page.waitForFunction(() => App.socket.listeners("account:passkeys").length === 0);
        await page.click('[data-account-tab="security"]');
        await page.waitForSelector("[data-passkey-add]:not([disabled])");
        assert.equal(await page.evaluate(() => App.socket.listeners("account:passkeys").length), 1);
      });

      await step("passkey signs in without username/password and issues an httpOnly session", async () => {
        await logout();
        await Promise.all([
          page.waitForNavigation({ waitUntil: "domcontentloaded" }),
          page.click("[data-passkey-login]")
        ]);
        assert.equal(new URL(page.url()).pathname, "/");
        const cookies = await page.cookies();
        const cookie = cookies.find(item => item.name === "auth_token");
        assert.ok(cookie?.httpOnly);
        assert.equal(cookie.sameSite, "Lax");
        assert.equal((await auth.verifySession(cookie.value)).userId, String(user._id));
      });

      await step("passkey follows the existing 2FA screen and returns to the requested local page", async () => {
        const secret = totp.generateSecret();
        await User.updateOne(
          { _id: user._id },
          { $set: { "settings.f2a.active": true, "settings.f2a.secret": secrets.encrypt(secret) } }
        );
        await logout();
        await page.goto(base + "/auth/login?redirect=%2Fprofile%3Ftab%3Dsecurity", { waitUntil: "domcontentloaded" });
        await Promise.all([
          page.waitForNavigation({ waitUntil: "domcontentloaded" }),
          page.click("[data-passkey-login]")
        ]);
        assert.equal(new URL(page.url()).searchParams.get("2fa"), "1");
        assert.equal(
          await page.$eval("[data-passkey-login]", button => button.parentElement.classList.contains("d-none")),
          true
        );
        assert.equal(
          (await page.cookies()).some(item => item.name === "auth_token" && item.value),
          false
        );
        await page.type('[name="twoFactorCode"]', totp.totpAt(secret, Date.now()));
        await Promise.all([
          page.waitForNavigation({ waitUntil: "domcontentloaded" }),
          page.click("#kt_sign_in_submit")
        ]);
        assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, "/profile?tab=security");
      });

      await step(
        "account reauthentication prefers Passkey and clears the password and 2FA code on switch",
        async () => {
          await page.setViewport({ width: 390, height: 844 });
          const check = page.evaluate(() => App.ensureRecentAuth({ force: true }));
          const method = "[data-recent-auth-method]";
          const input = "[data-recent-auth-password]";
          const code = "[data-recent-auth-code]";
          await page.waitForSelector(method, { visible: true });
          assert.equal(await page.$eval(method, select => select.value), "passkey");
          await page.waitForSelector(input, { hidden: true });
          await page.select(method, "password");
          await page.waitForSelector(code, { visible: true });
          assert.equal(await page.$eval(".swal2-html-container", el => el.scrollHeight <= el.clientHeight + 1), true);
          await page.type(input, "test");
          await page.type(code, "123456");
          await page.click("[data-recent-auth-show-password]");
          assert.equal(await page.$eval(input, el => el.type), "text");
          await page.select(method, "passkey");
          await page.select(method, "password");
          assert.deepEqual(await page.$eval(input, el => [el.type, el.value]), ["password", ""]);
          assert.equal(await page.$eval(code, el => el.value), "");
          await page.select(method, "passkey");
          const verified = page.waitForResponse(response => response.url().endsWith("/api/auth/reauthenticate"));
          await page.click(".swal2-confirm");
          assert.equal((await verified).status(), 200);
          assert.equal(await check, true);
          await page.waitForSelector(".swal2-popup", { hidden: true });
          await User.updateOne({ _id: user._id }, { $set: { "settings.f2a.active": false } });
          await securityPage();
        }
      );

      await step("Cancel removal leaves the credential intact; confirmed removal revokes other sessions", async () => {
        const count = mutations.length;
        await page.locator("[data-passkey-list] .btn-light-danger").click();
        await page.waitForSelector(".swal2-cancel", { visible: true });
        await respond(true);
        await page.waitForSelector("[data-passkey-add]:not([disabled])");
        await page.locator("[data-passkey-list] .btn-light-danger").click();
        await page.waitForSelector(".swal2-confirm", { visible: true });
        await respond();
        await dialog(vi.passkey.password_prompt, undefined, true);
        assert.equal(mutations.length, count);
        assert.equal(await Passkey.countDocuments({ user: user._id }), 1);
        const other = await auth.createSession(await User.findById(user._id), {
          ip: "127.0.0.1",
          get: () => "Other browser"
        });
        limiter.reset();
        await page.locator("[data-passkey-list] .btn-light-danger").click();
        await page.waitForSelector(".swal2-confirm", { visible: true });
        await respond();
        await dialog(vi.passkey.password_prompt, password);
        await page.waitForFunction(
          empty => document.querySelector("[data-passkey-list]")?.textContent === empty,
          {},
          vi.passkey.empty
        );
        assert.equal(await Passkey.countDocuments({ user: user._id }), 0);
        await assert.rejects(auth.verifySession(other.token));
      });

      await step("a removed passkey fails with a toast and keeps password sign-in usable", async () => {
        await logout();
        const failed = page.waitForResponse(response => response.url().endsWith("/api/auth/login/passkey/verify"));
        await page.click("[data-passkey-login]");
        assert.equal((await failed).status(), 401);
        await page.waitForSelector("[data-passkey-login]:not([disabled])");
        assert.equal(new URL(page.url()).pathname, "/auth/login");
        assert.equal(await page.$eval("#kt_sign_in_submit", button => button.disabled), false);
        assert.deepEqual(errors, []);
      });
    } finally {
      await browser?.close();
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      await new Promise(resolve => realtime.io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
