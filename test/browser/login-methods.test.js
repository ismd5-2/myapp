const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const rateLimit = require("../../middleware/rateLimit");

test(
  "browser Website switches, social buttons, Telegram OTP, CAPTCHA threshold and mobile",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_login_methods_browser" });
    await mongoose.connection.dropDatabase();
    const previousUrl = process.env.APP_URL,
      originalFetch = global.fetch;
    const server = createApp().listen(0, "127.0.0.1");
    let browser,
      base,
      otpCode,
      page,
      interaction = "setup";
    const errors = [];
    const captchaActions = [];
    const captchaTokens = [];
    const blockedCaptchaHosts = new Set(["www.google.com", "www.recaptcha.net"]);
    let rejectNextCaptcha = false;
    global.fetch = async (url, options) => {
      if (String(url).startsWith("https://api.telegram.org/")) {
        const payload = JSON.parse(options.body);
        const match = payload.text?.match(/: (\d{6})/);
        if (match) otpCode = match[1];
        return new Response(JSON.stringify({ ok: true, result: {} }), {
          headers: { "content-type": "application/json" }
        });
      }
      if (String(url) === "https://www.google.com/recaptcha/api/siteverify") {
        const token = new URLSearchParams(options.body).get("response");
        const action = token?.match(/^browser-captcha-([a-z_0-9]+):\d+$/)?.[1] || "";
        captchaActions.push(action);
        captchaTokens.push(token);
        const score = rejectNextCaptcha ? 0.1 : 0.9;
        rejectNextCaptcha = false;
        return new Response(
          JSON.stringify({
            success: action.length > 0,
            hostname: "localhost",
            challenge_ts: new Date().toISOString(),
            action,
            score
          }),
          { headers: { "content-type": "application/json" } }
        );
      }
      return originalFetch(url, options);
    };
    try {
      await new Promise(resolve => server.once("listening", resolve));
      base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base }
      ]);
      await services.config.load();
      const password = "browser-login-methods-password";
      const admin = await User.create({
        name: "Admin",
        email: "admin@example.invalid",
        role: "admin",
        passwordHash: await bcrypt.hash(password, 8),
        settings: { loginAlerts: false }
      });
      const user = await User.create({
        name: "User",
        username: "browser_user",
        email: "browser@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        telegram: { chatId: "987654", username: "browser", linkedAt: new Date() },
        settings: { loginAlerts: false }
      });
      await services.loginMethodsSettings.update({
        googleEnabled: true,
        googleClientId: "browser-google-client",
        googleClientSecret: "browser-google-secret",
        facebookEnabled: true,
        facebookAppId: "browser-facebook-app",
        facebookAppSecret: "browser-facebook-secret",
        telegramEnabled: true,
        telegramBotToken: "browser-bot-token",
        telegramWebhookSecret: "browser_webhook_secret_1234",
        captchaEnabled: true,
        captchaProvider: "recaptcha_v3",
        captchaSiteKey: "browser-site-key",
        captchaSecret: "browser-captcha-secret",
        captchaMinScore: 0.5
      });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      let context = await browser.createBrowserContext();
      page = modalEditorInteractions(await context.newPage());
      const attach = async current => {
        current.on("pageerror", error => errors.push(error.message));
        await current.setRequestInterception(true);
        current.on("request", request => {
          const url = new URL(request.url());
          if (url.pathname === "/recaptcha/api.js" && ["www.google.com", "www.recaptcha.net"].includes(url.hostname)) {
            if (blockedCaptchaHosts.has(url.hostname)) return request.abort("failed");
            return request.respond({
              status: 200,
              contentType: "application/javascript",
              body:
                url.searchParams.get("render") === "explicit"
                  ? `let token = "";
                     window.grecaptcha = {
                       ready: callback => callback(),
                       render: (container, options) => {
                         const button = document.createElement("button");
                         button.type = "button";
                         button.textContent = "CAPTCHA fixture";
                         button.setAttribute("data-fixture-captcha-v2", "");
                         button.addEventListener("click", () => {
                           token = "browser-captcha-v2:1";
                           options.callback(token);
                         });
                         container.append(button);
                         return 0;
                       },
                       getResponse: () => token,
                       reset: () => { token = ""; }
                     };`
                  : `window.grecaptcha={
            ready:function(callback){callback();},
            execute:function(siteKey, options){
              window.__fixtureCaptchaAction=options.action;
              window.__fixtureCaptchaAttempts=(window.__fixtureCaptchaAttempts || 0) + 1;
              return Promise.resolve("browser-captcha-"+options.action+":"+window.__fixtureCaptchaAttempts);
            }
          };`
            });
          }
          return request.continue();
        });
      };
      await attach(page);
      const click = async selector => {
        interaction = selector + " (visible)";
        await page.waitForSelector(selector, { visible: true });
        interaction = selector + " (scroll)";
        await page.$eval(selector, el => el.scrollIntoView({ block: "center", behavior: "instant" }));
        interaction = selector + " (hit target)";
        await page.waitForFunction(
          selector => {
            const el = document.querySelector(selector);
            if (!el || el.disabled) return false;
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          },
          {},
          selector
        );
        interaction = selector + " (click)";
        // Provider state may rerender the button after the hit-target check; resolve it again on retry.
        await page.locator(selector).click();
      };
      const go = async path => {
        await page.goto(base + path, { waitUntil: "domcontentloaded" });
        await page.waitForNetworkIdle({ idleTime: 300 });
        await page.waitForFunction(() =>
          window.AuthMethods?.ready ? window.AuthMethods.ready.then(() => true) : true
        );
      };
      await go("/auth/register");
      await page.waitForFunction(() =>
        /làm mới|refresh/i.test(document.querySelector("[data-auth-captcha] [role=status]").textContent)
      );
      blockedCaptchaHosts.delete("www.recaptcha.net");
      await click("[data-auth-captcha-refresh]");
      await page.waitForFunction(() => Boolean(window.grecaptcha?.execute));
      blockedCaptchaHosts.clear();
      let registrations = 0;
      page.on("request", r => {
        if (r.url().endsWith("/api/auth/register") && r.method() === "POST") registrations++;
      });
      await page.type('[name="username"]', "browser_new");
      await page.type('[name="email"]', "browser-new@example.invalid");
      await page.type('[name="password"]', password);
      await page.type('[name="confirm-password"]', password);
      await page.locator('[name="privacyConsent"]').click();
      rejectNextCaptcha = true;
      await click("#kt_sign_up_submit");
      await page.waitForFunction(() =>
        /làm mới|refresh/i.test(document.querySelector("[data-auth-captcha] [role=status]").textContent)
      );
      assert.equal(await page.$eval('[name="email"]', input => input.value), "browser-new@example.invalid");
      assert.equal(await page.$eval('[name="password"]', input => input.value.length > 0), true);
      await click("[data-auth-captcha-refresh]");
      await click("#kt_sign_up_submit");
      await page.waitForFunction(() => location.pathname === "/auth/login");
      assert.equal(registrations, 2);
      assert.deepEqual(captchaActions.slice(-2), ["register", "register"]);
      assert.notEqual(captchaTokens.at(-1), captchaTokens.at(-2));
      assert.equal(
        await page.$eval("[data-auth-captcha]", el => el.classList.contains("d-none")),
        true,
        "login below the CAPTCHA threshold leaves the panel hidden"
      );
      await page.waitForSelector('[data-social-provider="google"]:not([hidden])');
      await page.waitForSelector('[data-social-provider="facebook"]:not([hidden])');
      const socialLayout = await page.evaluate(() => {
        const google = document.querySelector('[data-social-provider="google"]');
        const facebook = document.querySelector('[data-social-provider="facebook"]');
        const g = google.getBoundingClientRect();
        const f = facebook.getBoundingClientRect();
        return {
          sameRow: Math.abs(g.top - f.top) < 2,
          googleIcon: google.querySelector("img")?.getAttribute("src") || "",
          facebookIcon: facebook.querySelector("img")?.getAttribute("src") || ""
        };
      });
      assert.equal(socialLayout.sameRow, true);
      assert.match(socialLayout.googleIcon, /google-icon\.svg$/);
      assert.match(socialLayout.facebookIcon, /facebook-3\.svg$/);
      await page.type('[name="username"]', user.email);
      await page.type('[name="password"]', "wrong-password");
      for (let i = 0; i < 4; i++) {
        await click("#kt_sign_in_submit");
        await page.waitForFunction(() => !document.querySelector("#kt_sign_in_submit").disabled);
      }
      assert.equal(captchaActions.filter(action => action === "login").length, 0);
      await page.setViewport({ width: 390, height: 844 });
      await go("/auth/login");
      await page.waitForSelector("[data-auth-captcha-refresh]", { visible: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      await page.type('[name="username"]', user.email);
      await page.type('[name="password"]', password);
      await click("#kt_sign_in_submit");
      await page.waitForFunction(() => location.pathname === "/auth/verify-email");
      await page.waitForSelector("[data-resend-verification]");
      assert.equal(captchaActions.at(-1), "login");
      await context.close();

      context = await browser.createBrowserContext();
      page = modalEditorInteractions(await context.newPage());
      await attach(page);
      await page.setViewport({ width: 320, height: 760 });
      for (const flow of [
        {
          page: "/auth/forgot-password",
          api: "/api/auth/password/forgot",
          action: "forgot_password",
          status: 200,
          input: "#reset-identifier",
          body: { identifier: "unknown-captcha-recovery@example.invalid" }
        },
        {
          page: "/support/access",
          api: "/api/support/guest/links",
          action: "support_access",
          status: 202,
          input: ".ticket-guest-form input[type=email]",
          body: { email: "unknown-captcha-support@example.invalid" }
        }
      ]) {
        interaction = flow.page;
        await go(flow.page);
        await page.waitForSelector("[data-auth-captcha-refresh]", { visible: true });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        const rejected = await page.evaluate(async ({ api, body }) => {
          try {
            await App.request(api, { method: "POST", body });
          } catch (error) {
            return error.data?.messageKey;
          }
        }, flow);
        assert.match(rejected, /^login_methods\.captcha_(required|recovery_required)$/);
        await page.type(flow.input, Object.values(flow.body)[0]);
        const response = page.waitForResponse(
          res => new URL(res.url()).pathname === flow.api && res.request().method() === "POST"
        );
        await click("form:has([data-auth-captcha]) button[type=submit]");
        assert.equal((await response).status(), flow.status);
        assert.equal(captchaActions.at(-1), flow.action);
      }
      await context.close();

      await services.loginMethodsSettings.update({
        captchaProvider: "recaptcha_v2",
        captchaV2SiteKey: "browser-v2-site-key",
        captchaV2Secret: "browser-v2-secret"
      });
      context = await browser.createBrowserContext();
      page = modalEditorInteractions(await context.newPage());
      await attach(page);
      await go("/auth/forgot-password");
      await page.type("#reset-identifier", "captcha-v2@example.invalid");
      await click("[data-fixture-captcha-v2]");
      await click("[data-auth-captcha-refresh]");
      assert.equal(await page.evaluate(() => window.grecaptcha.getResponse(0)), "");
      await click("[data-fixture-captcha-v2]");
      const v2Result = page.waitForResponse(
        res => res.url().endsWith("/api/auth/password/forgot") && res.request().method() === "POST"
      );
      await click("form:has([data-auth-captcha]) button[type=submit]");
      assert.equal((await v2Result).status(), 200);
      assert.equal(captchaActions.at(-1), "v2");
      await context.close();
      await services.loginMethodsSettings.update({ captchaProvider: "recaptcha_v3" });

      context = await browser.createBrowserContext();
      rateLimit.reset();
      page = modalEditorInteractions(await context.newPage());
      await attach(page);
      await page.goto(base + "/auth/login", { waitUntil: "domcontentloaded" });
      await page.waitForNetworkIdle({ idleTime: 300 });
      await page.waitForSelector("[data-telegram-start]:not([hidden])");
      await page.type('[name="username"]', user.email);
      await click("[data-telegram-start]");
      await page.waitForSelector("[data-telegram-code]:not([hidden])");
      for (let i = 0; i < 100 && !otpCode; i++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.match(otpCode, /^\d{6}$/);
      await page.type('[name="telegramCode"]', otpCode);
      await click("#kt_sign_in_submit");
      await page.waitForFunction(() => location.pathname === "/auth/verify-email");
      await page.waitForSelector("[data-resend-verification]");
      await page.goto(base + "/profile?tab=security", { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-account-provider="telegram"]');
      assert.match(await page.$eval('[data-account-provider="telegram"]', el => el.textContent), /Gỡ|Unlink/);
      assert.equal(await page.evaluate(() => App.socket.listeners("auth:methods").length), 1);
      let unlinkCalls = 0;
      page.on("request", r => {
        if (r.url().endsWith("/api/auth/telegram") && r.method() === "DELETE") unlinkCalls++;
      });
      await click('[data-account-provider="telegram"]');
      await page.waitForSelector(".swal2-cancel", { visible: true });
      await click(".swal2-cancel");
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal(unlinkCalls, 0);
      await page.goto(base + "/profile", { waitUntil: "domcontentloaded" });
      interaction = "profile listener cleanup";
      await page.waitForFunction(() => window.App?.socket && App.socket.listeners("auth:methods").length === 0);
      assert.equal(await page.evaluate(() => App.socket.listeners("auth:methods").length), 0);
      await context.close();
      context = await browser.createBrowserContext();
      page = modalEditorInteractions(await context.newPage());
      await attach(page);
      const session = await services.auth.createSession(admin, { ip: "127.0.0.1", get: () => "browser" });
      await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
      await page.goto(base + "/admin?tab=site", { waitUntil: "domcontentloaded" });
      await page.waitForNetworkIdle({ idleTime: 300 });
      await click('[data-site-settings-tab="login"]');
      await page.waitForSelector('[data-login-setting="googleEnabled"]');
      assert.equal(await page.$eval('[data-login-setting="googleClientSecret"]', el => el.value), "");
      assert.equal(await page.$eval('[data-login-setting="googleEnabled"]', el => el.checked), true);
      await click('[data-login-setting="googleEnabled"]');
      await click('[data-login-setting="facebookEnabled"]');
      await click('[data-login-setting="telegramEnabled"]');
      await click('[data-login-setting="captchaEnabled"]');
      // FormValidation replays a valid submit on the next task. Checkbox values
      // already changed locally, so wait for the actual write before checking saved state.
      const settingsSaved = page.waitForResponse(
        response =>
          new URL(response.url()).pathname === "/api/admin/site-settings" && response.request().method() === "PUT"
      );
      await click("[data-login-methods-save]");
      assert.equal((await settingsSaved).status(), 200);
      await page.waitForFunction(
        () =>
          !document.querySelector('[data-login-setting="captchaEnabled"]').checked &&
          !document.querySelector("[data-login-methods-save]").disabled
      );
      assert.equal(services.loginMethodsSettings.publicSettings().google, false);
      await context.close();
      context = await browser.createBrowserContext();
      page = modalEditorInteractions(await context.newPage());
      await attach(page);
      await page.goto(base + "/auth/register", { waitUntil: "domcontentloaded" });
      await page.waitForNetworkIdle({ idleTime: 300 });
      assert.equal(await page.$eval("[data-auth-captcha]", el => el.classList.contains("d-none")), true);
      assert.equal(await page.$eval('[data-social-provider="google"]', el => el.hidden), true);
      assert.equal(await page.$eval('[data-social-provider="facebook"]', el => el.hidden), true);
      for (const [role, target] of [
        ["user", "/support/tickets"],
        ["admin", "/support/tickets?filter=open&next=a%2Fb#list"]
      ]) {
        const account = await User.create({
          name: "Redirect " + role,
          email: role + "-redirect@example.invalid",
          role,
          passwordHash: await bcrypt.hash(password, 8),
          emailVerification: { verified: true },
          settings: { loginAlerts: false }
        });
        await context.close();
        context = await browser.createBrowserContext();
        page = modalEditorInteractions(await context.newPage());
        await attach(page);
        await go("/support/tickets");
        assert.equal(page.url(), base + "/auth/login?redirect=%2Fsupport%2Ftickets");
        if (role === "admin") await go("/auth/login?redirect=" + encodeURIComponent(target));
        await page.type('[name="username"]', account.email);
        await page.type('[name="password"]', password);
        const login = page.waitForResponse(
          response => response.url() === base + "/api/auth/login" && response.request().method() === "POST"
        );
        await click("#kt_sign_in_submit");
        assert.equal((await login).status(), 200, role);
        await page.waitForFunction(() => location.pathname === "/support/tickets");
        assert.equal(page.url(), base + target, role);
        const otherTab = await context.newPage();
        const reopened = await otherTab.goto(base + "/auth/login?redirect=%2Fsupport%2Ftickets", {
          waitUntil: "domcontentloaded"
        });
        assert.equal(reopened.status(), 200);
        assert.equal(otherTab.url(), base + "/support/tickets");
      }
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error("BROWSER_DIAGNOSTIC", interaction, page?.url(), errors);
      if (page && interaction.startsWith("["))
        console.error(
          await page.evaluate(
            selector => {
              const el = document.querySelector(selector);
              if (!el) return { exists: false };
              const r = el.getBoundingClientRect(),
                hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
              return {
                exists: true,
                disabled: el.disabled,
                hidden: el.hidden,
                rect: { x: r.x, y: r.y, width: r.width, height: r.height },
                hit: hit?.className,
                scroll: {
                  y: scrollY,
                  height: innerHeight,
                  body: document.body.scrollHeight,
                  doc: document.documentElement.scrollHeight
                },
                parents: Array.from(
                  (function* () {
                    let n = el;
                    while (n) {
                      yield n;
                      n = n.parentElement;
                    }
                  })()
                ).map(n => ({
                  tag: n.tagName,
                  id: n.id,
                  cls: n.className,
                  overflow: getComputedStyle(n).overflow,
                  height: n.clientHeight,
                  scroll: n.scrollHeight,
                  top: n.scrollTop
                }))
              };
            },
            interaction.replace(/ \(.*\)$/, "")
          )
        );
      throw error;
    } finally {
      await browser?.close();
      global.fetch = originalFetch;
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      rateLimit.reset();
    }
  }
);
