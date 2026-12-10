const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const emailOutbox = require("../../services/emailOutbox");
const realtimeCluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test(
  "R5 account journeys: CSP, drafts, realtime lifecycle, mobile and tenant boundaries",
  { timeout: 180000 },
  async t => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_r5_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const errors = [];
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: true, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" },
        { key: "login_captcha_enabled", value: false, type: "boolean" }
      ]);
      await services.config.load();
      const password = "r5-browser-password";
      const [user, other] = await User.create([
        {
          name: "R5 Owner",
          username: "r5_owner",
          emailVerification: { verified: true, verifiedAt: new Date() },
          email: "r5-owner@example.invalid",
          passwordHash: await bcrypt.hash(password, 8),
          settings: { loginAlerts: false }
        },
        {
          name: "R5 Other",
          username: "r5_other",
          email: "r5-other@example.invalid",
          passwordHash: await bcrypt.hash(password, 8),
          settings: { loginAlerts: false }
        }
      ]);
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on("pageerror", error => errors.push(error.message));
      await page.evaluateOnNewDocument(() => {
        window.__r5Csp = [];
        document.addEventListener("securitypolicyviolation", event =>
          window.__r5Csp.push({
            disposition: event.disposition,
            directive: event.effectiveDirective,
            blocked: event.blockedURI
          })
        );
      });
      const ready = selector =>
        page.waitForFunction(
          selector =>
            !!document.querySelector(selector) && !!window.App?.request && !document.querySelector(".page-loader.show"),
          {},
          selector
        );
      const noOverflow = async () =>
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1));
      const setInput = (selector, value) =>
        page.$eval(
          selector,
          (input, value) => {
            input.value = value;
            input.dispatchEvent(new Event("input", { bubbles: true }));
          },
          value
        );
      const clickTab = async tab => {
        await page.mouse.move(0, 0);
        await page
          .locator('[data-account-tab="' + tab + '"]')
          .filter(element => {
            const rect = element.getBoundingClientRect();
            return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          })
          .click();
        await page.waitForFunction(
          tab =>
            document.querySelector('[data-account-tab="' + tab + '"]')?.getAttribute("aria-selected") === "true" &&
            !document.querySelector("#account-section[aria-busy]"),
          {},
          tab
        );
      };

      await t.test("desktop auth forms and invalid login return the standardized API error", async () => {
        await page.setViewport({ width: 1440, height: 900 });
        for (const [path, selector] of [
          ["/auth/register", "#kt_sign_up_form"],
          ["/auth/forgot-password", "#kt_sign_in_form"],
          ["/auth/login", "#kt_sign_in_form"]
        ]) {
          await page.goto(base + path, { waitUntil: "domcontentloaded" });
          await ready(selector);
          await noOverflow();
        }
        await setInput('[name="username"]', user.email);
        await setInput('[name="password"]', "wrong-password");
        const failed = page.waitForResponse(
          response => response.url().endsWith("/api/auth/login") && response.request().method() === "POST"
        );
        await page.locator('#kt_sign_in_form [type="submit"]').click();
        const response = await failed;
        assert.equal(response.status(), 401);
        const body = await response.json();
        assert.equal(body.status, false);
        assert.equal(body.code, 401);
        assert.equal(body.data, null);
        await page.waitForSelector(".app-toast-error");
        await page.waitForFunction(() => !document.querySelector('#kt_sign_in_form [type="submit"]').disabled);
        await setInput('[name="password"]', password);
        const navigation = page.waitForNavigation({ waitUntil: "domcontentloaded" });
        await page.locator('#kt_sign_in_form [type="submit"]').click();
        await navigation;
        assert.equal(await page.evaluate(() => document.body.dataset.appAuthenticated), "true");
      });

      await t.test(
        "mobile registration, email verification and password reset use real forms with delivery doubles",
        async () => {
          const emailTemplates = require("../../services/emailTemplates");
          const originalSend = emailTemplates.send;
          const originalUrl = process.env.APP_URL;
          const delivery = [];
          emailTemplates.send = async (kind, to, variables) => {
            delivery.push({ kind, to, variables });
            return {};
          };
          process.env.APP_URL = base;
          await services.config.set("require_email_verification", true, "boolean");
          const registrationContext = await browser.createBrowserContext();
          const registration = await registrationContext.newPage();
          await registration.setCookie({ name: "qit_cookie_consent", value: "v1_necessary", url: base });
          registration.on("pageerror", error => errors.push(error.message));
          await registration.setViewport({ width: 390, height: 844 });
          const input = (selector, value) =>
            registration.$eval(
              selector,
              (element, value) => {
                element.value = value;
                element.dispatchEvent(new Event("input", { bubbles: true }));
              },
              value
            );
          try {
            await registration.goto(base + "/auth/register", { waitUntil: "domcontentloaded" });
            await registration.waitForFunction(() => !!window.App?.request);
            await input('[name="username"]', "r5_registered");
            await input('[name="email"]', "r5-registered@example.invalid");
            await input('[name="password"]', password);
            await input('[name="confirm-password"]', password);
            await registration.locator('[name="privacyConsent"]').click();
            const [registered] = await Promise.all([
              registration.waitForResponse(response => response.url().endsWith("/api/auth/register")),
              registration.waitForNavigation({ waitUntil: "domcontentloaded" }),
              registration.locator('#kt_sign_up_form [type="submit"]').click()
            ]);
            assert.equal(registered.status(), 201);
            assert.equal(new URL(registration.url()).pathname, "/auth/verify-email");
            const link = delivery.find(item => item.kind === "verification").variables.link;
            const verified = registration.waitForResponse(response =>
              response.url().endsWith("/email/verification/confirm")
            );
            await registration.goto(link, { waitUntil: "domcontentloaded" });
            assert.equal((await verified).status(), 200);
            assert.equal((await User.findOne({ username: "r5_registered" })).emailVerification.verified, true);
            await registration.goto(base + "/auth/forgot-password", { waitUntil: "domcontentloaded" });
            await registration.waitForFunction(() => !!window.App?.request);
            await input('[name="username"]', "r5-registered@example.invalid");
            const forgot = registration.waitForResponse(response => response.url().endsWith("/password/forgot"));
            await registration.locator('#kt_sign_in_form [type="submit"]').click();
            assert.equal((await forgot).status(), 200);
            await registration.waitForSelector(".app-toast-success");
            const resetLink = delivery.find(item => item.kind === "reset").variables.link;
            await registration.goto(resetLink, { waitUntil: "domcontentloaded" });
            await registration.waitForFunction(() => !!window.App?.request);
            await input('[name="password"]', "r5-new-password");
            await input('[name="confirmPassword"]', "r5-new-password");
            const reset = registration.waitForResponse(response => response.url().endsWith("/password/reset"));
            const returned = registration.waitForNavigation({ waitUntil: "domcontentloaded" });
            await registration.locator('#kt_sign_in_form [type="submit"]').click();
            assert.equal((await reset).status(), 200);
            await returned;
            assert.equal(new URL(registration.url()).pathname, "/auth/login");
            const account = await User.findOne({ username: "r5_registered" }).select("+passwordHash");
            assert.equal(await bcrypt.compare("r5-new-password", account.passwordHash), true);
            const replay = await registration.evaluate(async token => {
              try {
                await App.request("/api/auth/password/reset", {
                  method: "POST",
                  body: { token, password: "r5-new-password", confirmPassword: "r5-new-password" }
                });
              } catch (error) {
                return error.status;
              }
            }, new URL(resetLink).searchParams.get("token"));
            assert.equal(replay, 400);
            assert.ok(
              await registration.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1)
            );
          } finally {
            emailTemplates.send = originalSend;
            if (originalUrl === undefined) delete process.env.APP_URL;
            else process.env.APP_URL = originalUrl;
            await services.config.set("require_email_verification", false, "boolean");
            await registrationContext.close();
          }
        }
      );

      await t.test("profile uses enforce CSP, blocks injected handlers and keeps cancelled drafts", async () => {
        const response = await page.goto(base + "/profile", { waitUntil: "domcontentloaded" });
        await ready("[data-profile-form]");
        assert.match(response.headers()["content-security-policy"], /script-src-attr 'none'/);
        assert.doesNotMatch(response.headers()["content-security-policy"], /script-src [^;]*'unsafe-inline'/);
        assert.deepEqual(
          await page.evaluate(() => window.__r5Csp.filter(event => event.disposition === "enforce")),
          []
        );
        await setInput('[data-profile-form] [name="name"]', "Unsent draft");
        await page.locator('[data-account-tab="security"]').click();
        await page.waitForSelector(".swal2-cancel", { visible: true });
        await page.locator(".swal2-cancel").click();
        await page.waitForFunction(() => !document.querySelector(".swal2-container"));
        assert.equal(await page.$eval('[data-profile-form] [name="name"]', input => input.value), "Unsent draft");
        assert.equal(
          await page.$eval('[data-account-tab="profile"]', tab => tab.getAttribute("aria-selected")),
          "true"
        );
        await setInput('[data-profile-form] [name="name"]', user.name);
        await clickTab("security");
        await page.waitForSelector("[data-password-form]");
        await page.waitForFunction(() => document.querySelector("[data-login-security]")?.dataset.bound === "1");
        assert.deepEqual(
          await page.evaluate(() => window.__r5Csp.filter(event => event.disposition === "enforce")),
          []
        );
        await page.evaluate(() => {
          const button = document.createElement("button");
          button.setAttribute("onclick", "window.__r5Attack = true");
          document.body.append(button);
          button.click();
          button.remove();
        });
        assert.equal(await page.evaluate(() => window.__r5Attack), undefined);
        await page.waitForFunction(() => window.__r5Csp.some(event => event.directive === "script-src-attr"));
      });

      await t.test("mobile en/dark/system and repeated activity tabs clean listeners and resync once", async () => {
        await page.setCookie({ name: "lang", value: "en", url: base });
        await page.evaluate(() => localStorage.setItem("data-bs-theme", "dark"));
        await page.setViewport({ width: 390, height: 844 });
        await page.goto(base + "/profile?tab=activity", { waitUntil: "domcontentloaded" });
        await ready("[data-account-activity]");
        await page.waitForFunction(() => window.App?.socket?.connected);
        assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
        assert.equal(await page.evaluate(() => document.documentElement.dataset.bsTheme), "dark");
        await noOverflow();
        for (let i = 0; i < 3; i++) {
          assert.equal(await page.evaluate(() => App.socket.listeners("account:activity").length), 1);
          await clickTab("profile");
          assert.equal(await page.evaluate(() => App.socket.listeners("account:activity").length), 0);
          await clickTab("activity");
        }
        let refreshes = 0;
        const count = request => {
          if (new URL(request.url()).pathname === "/api/auth/activity") refreshes++;
        };
        await page.waitForFunction(
          () => document.querySelector("[data-account-activity]")?.dataset.activityLoaded === "1"
        );
        page.on("request", count);
        const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/activity");
        assert.equal(await page.evaluate(() => App.socket.listeners("account:activity").length), 1);
        await page.evaluate(() => {
          window.__r5ConnectErrors = [];
          App.socket.on("connect_error", error => window.__r5ConnectErrors.push(error.message));
          App.socket.disconnect();
        });
        await page.evaluate(() => {
          App.socket.connect();
        });
        try {
          await Promise.all([page.waitForFunction(() => App.socket.connected), refreshed]);
        } catch (error) {
          t.diagnostic(
            JSON.stringify(
              await page.evaluate(() => ({
                errors: window.__r5ConnectErrors,
                connected: App.socket.connected,
                listeners: App.socket.listeners("connect").length,
                activity: document.querySelector("[data-account-activity]")?.dataset,
                cookie: document.cookie.replace(/csrf_token=[^;]+/, "csrf_token=redacted")
              }))
            )
          );
          throw error;
        }
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(refreshes, 1);
        page.off("request", count);
        await page.evaluate(() => localStorage.setItem("data-bs-theme", "system"));
        await page.reload({ waitUntil: "domcontentloaded" });
        await ready("[data-account-activity]");
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
        await page.waitForFunction(() => document.documentElement.dataset.bsTheme === "dark");
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
        await page.waitForFunction(() => document.documentElement.dataset.bsTheme === "light");
        await noOverflow();
        await page.goBack({ waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => !!document.querySelector("[data-account-tabs]"));
      });

      await t.test(
        "custom-code scope is reset before admin; outbox detail is safe and deletion cancellation sends no mutation",
        async () => {
          const admin = await User.create({
            name: "R5 Admin",
            email: "r5-admin@example.invalid",
            passwordHash: "unused",
            role: "admin",
            settings: { loginAlerts: false }
          });
          const adminContext = await browser.createBrowserContext();
          const adminPage = await adminContext.newPage();
          adminPage.on("pageerror", error => errors.push(error.message));
          const session = await services.auth.createSession(admin, { ip: "127.0.0.1", get: () => "R5 Admin browser" });
          await adminPage.setCookie(
            ...(await sessionCookies(base, session.token)),
            { name: "lang", value: "en", url: base },
            { name: "qit_cookie_consent", value: "v1_necessary", url: base }
          );
          await adminPage.setRequestInterception(true);
          const mutations = [];
          adminPage.on("request", request => {
            if (new URL(request.url()).pathname === "/custom/custom.js")
              return request.respond({
                status: 200,
                contentType: "application/javascript",
                body: "window.__r5Custom = true;"
              });
            if (request.url().includes("/api/admin/outbox") && request.method() !== "GET")
              mutations.push(request.method());
            request.continue();
          });
          try {
            await adminPage.goto(base + "/", { waitUntil: "domcontentloaded" });
            await adminPage.waitForFunction(() => window.__r5Custom === true && !!window.App?.loadPage);
            const navigation = adminPage.waitForNavigation({ waitUntil: "domcontentloaded" });
            await adminPage.evaluate(() => {
              App.loadPage("/admin?tab=users");
            });
            await navigation;
            await adminPage.waitForSelector("[data-admin-users-body]");
            assert.equal(await adminPage.evaluate(() => window.__r5Custom), undefined);
            assert.equal(await adminPage.$eval('meta[name="app-csp-scope"]', meta => meta.content), "protected");
            await adminPage.goto(base + "/profile", { waitUntil: "domcontentloaded" });
            await adminPage.waitForFunction(() => !!window.App?.navigate);
            assert.equal(await adminPage.evaluate(() => window.__r5Custom), undefined);
            assert.equal(await adminPage.$('script[src*="/custom/custom.js"]'), null);
            assert.equal(await adminPage.$('link[href*="/custom/custom.css"]'), null);
            await adminPage.evaluate(() => App.navigate("/admin?tab=users"));
            await adminPage.waitForSelector("[data-admin-users-body]");
            assert.equal(await adminPage.evaluate(() => window.__r5Custom), undefined);
            const queued = await emailOutbox.enqueue({
              to: "outbox@example.invalid",
              subject: "R5 queued mail",
              text: "Private message",
              html: '<img src=x onerror="window.__r5MailAttack=true">'
            });
            await adminPage.goto(base + "/admin?tab=outbox", { waitUntil: "domcontentloaded" });
            await adminPage.waitForFunction(() =>
              document.querySelector("[data-admin-panel]")?.textContent.includes("R5 queued mail")
            );
            await adminPage.setViewport({ width: 390, height: 844 });
            assert.ok(
              await adminPage.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1)
            );
            const menuAction = async key => {
              await adminPage.$eval("[data-admin-panel] .dropdown-toggle", button => button.click());
              await adminPage.waitForFunction(
                key => {
                  const entry = [...document.querySelectorAll(".dropdown-menu.show .dropdown-item")].find(
                    item => item.textContent.trim() === App.t(key)
                  );
                  if (!entry || entry.closest("[inert]")) return false;
                  entry.click();
                  return true;
                },
                {},
                key
              );
            };
            await menuAction("frontend.admin_operations.view_email_details");
            await adminPage.waitForSelector("#email-outbox-detail-modal.show");
            assert.match(
              await adminPage.$eval("#email-outbox-detail-modal", modal => modal.textContent),
              /Private message/
            );
            assert.equal(await adminPage.evaluate(() => window.__r5MailAttack), undefined);
            await adminPage.locator('#email-outbox-detail-modal [data-bs-dismiss="modal"]').click();
            await adminPage.waitForFunction(
              () =>
                getComputedStyle(document.querySelector("#email-outbox-detail-modal")).display === "none" &&
                !document.querySelector(".modal-backdrop")
            );
            await menuAction("frontend.admin_operations.delete_from_outbox");
            await adminPage.waitForSelector(".swal2-cancel", { visible: true });
            await adminPage.locator(".swal2-cancel").click();
            await adminPage.waitForFunction(() => !document.querySelector(".swal2-container"));
            assert.deepEqual(mutations, []);
            assert.equal((await emailOutbox.details(queued.id)).subject, "R5 queued mail");
            await adminPage.evaluate(() => {
              document.querySelector('[data-admin-tab="users"]').click();
            });
            await adminPage.waitForSelector("[data-admin-users-body]");
            assert.equal(await adminPage.evaluate(() => App.socket.listeners("email:outbox").length), 0);
            assert.equal(await adminPage.$("#email-outbox-detail-modal"), null);
          } finally {
            await adminContext.close();
          }
        }
      );

      await t.test(
        "separate account context cannot access admin; replacing a session logs out the old browser",
        async () => {
          const secondContext = await browser.createBrowserContext();
          const second = await secondContext.newPage();
          second.on("pageerror", error => errors.push(error.message));
          const session = await services.auth.createSession(other, { ip: "127.0.0.1", get: () => "R5 other browser" });
          await second.setCookie(...(await sessionCookies(base, session.token)));
          await second.goto(base + "/profile", { waitUntil: "domcontentloaded" });
          await second.waitForFunction(() => !!window.App?.request);
          assert.equal(await second.$eval('[data-profile-form] [name="name"]', input => input.value), other.name);
          const denial = await second.evaluate(async () => {
            try {
              await App.request("/api/admin/users");
            } catch (error) {
              return { status: error.status, body: error.data };
            }
          });
          assert.equal(denial.status, 403);
          assert.equal(denial.body.code, 403);
          assert.equal(denial.body.status, false);
          assert.equal(denial.body.data, null);
          await page.goto(base + "/profile", { waitUntil: "domcontentloaded" });
          await ready("[data-profile-form]");
          await page.waitForFunction(() => App.socket.connected);
          assert.equal(await page.$eval('[data-profile-form] [name="name"]', input => input.value), user.name);
          await services.auth.createSession(user, { ip: "127.0.0.2", get: () => "R5 replacement browser" });
          await page.waitForFunction(() => location.pathname === "/auth/login");
          await ready("#kt_sign_in_form");
          assert.equal((await second.evaluate(() => App.request("/api/auth/me"))).data.user.email, other.email);
          await secondContext.close();
        }
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await realtimeCluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
