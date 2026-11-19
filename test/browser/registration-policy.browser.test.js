"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const LoginFlow = require("../../models/LoginFlow");
const limiter = require("../../middleware/rateLimit");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const { sessionCookies } = require("../helpers/core-client");

test(
  "registration browser: unchecked consent, social consent, bilingual layouts and Admin open/close",
  { timeout: 180000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_registration_browser" });
    await mongoose.connection.dropDatabase();
    const previousUrl = process.env.APP_URL;
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false },
        { key: "site_url", value: base }
      ]);
      await services.config.load();
      services.realtime.init(server);
      await services.loginMethodsSettings.update({
        googleEnabled: true,
        googleClientId: "registration-google-fixture",
        googleClientSecret: "registration-google-fixture-secret"
      });
      const password = "registration-browser-password";
      const admin = await User.create({
        name: "Registration Admin",
        username: "registration_admin",
        email: "registration-admin@example.invalid",
        role: "admin",
        passwordHash: bcrypt.hashSync(password, 8),
        settings: { loginAlerts: false }
      });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      // Registration consent is distinct from optional analytics cookies.
      // Simulate a visitor who has explicitly selected essential-only cookies.
      await page.setCookie({ name: "qit_cookie_consent", value: "v1_necessary", url: base });
      const errors = [],
        writes = [],
        socialStarts = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setRequestInterception(true);
      page.on("request", request => {
        const url = new URL(request.url());
        if (url.origin !== base)
          return request.respond({
            status: 200,
            contentType: "text/html",
            body: "<!doctype html><title>OAuth fixture</title>"
          });
        if (request.method() === "POST" && url.pathname === "/api/auth/register")
          writes.push(JSON.parse(request.postData()));
        if (request.method() === "POST" && url.pathname === "/api/auth/social/google/start")
          socialStarts.push(JSON.parse(request.postData()));
        return request.continue();
      });
      const go = async url => {
        await page.goto(base + url, { waitUntil: "networkidle0" });
        await page.waitForFunction(() =>
          window.AuthMethods?.ready ? window.AuthMethods.ready.then(() => true) : true
        );
      };
      const fill = async suffix => {
        await page.evaluate(
          ({ suffix, password }) => {
            const form = document.querySelector("#kt_sign_up_form");
            for (const [name, value] of Object.entries({
              username: "browser_signup_" + suffix,
              email: suffix + "@registration.invalid",
              password,
              "confirm-password": password
            })) {
              form.elements.namedItem(name).value = value;
              form.elements.namedItem(name).dispatchEvent(new Event("input", { bubbles: true }));
            }
          },
          { suffix, password }
        );
      };
      let index = 0;
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            limiter.reset();
            await page.setCookie({ name: "lang", value: lang, url: base });
            await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), theme);
            await page.setViewport({ width, height: 900 });
            await go("/auth/register");
            await page.waitForFunction(() => !!window.App?.forms);
            assert.equal(await page.$eval('[name="privacyConsent"]', input => input.checked), false);
            const consentDetails = await page.$eval("#registration-consent-description", el => ({
              text: el.textContent.replace(/\s+/g, " ").trim(),
              links: Array.from(el.querySelectorAll("a[href]"), link => ({
                path: new URL(link.href).pathname,
                target: link.target,
                rel: link.rel
              }))
            }));
            assert.ok(consentDetails.text.length > 30 && !consentDetails.text.includes("auth.registration_consent"));
            assert.deepEqual(
              consentDetails.links.map(link => link.path),
              ["/terms", "/privacy"]
            );
            assert.ok(consentDetails.links.every(link => link.target === "_blank" && link.rel.includes("noopener")));
            assert.equal(await page.$eval('[name="privacyConsent"]', input => input.required), true);
            assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
            assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-bs-theme")), theme);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            if (index === 0) {
              await page.locator('[data-social-provider="google"]').click();
              await page.waitForFunction(() => document.activeElement?.name === "privacyConsent");
              assert.equal(socialStarts.length, 0, "social registration cannot start without consent");
            }
            await fill(String(index++));
            const before = writes.length;
            await page.locator("#kt_sign_up_submit").click();
            await page.waitForFunction(() => document.activeElement?.name === "privacyConsent");
            assert.equal(writes.length, before, "missing consent never reaches the API");
            if (lang === "vi" && theme === "light" && width === 390) {
              const screenshot = process.env.REGISTRATION_SCREENSHOT || ".tmp/registration-policy-mobile.png";
              await fs.mkdir(path.dirname(screenshot), { recursive: true });
              await page.screenshot({ path: screenshot, fullPage: true });
            }
          }
      await page.locator('[name="privacyConsent"]').click();
      const registered = page.waitForResponse(
        response => response.url().endsWith("/api/auth/register") && response.request().method() === "POST"
      );
      const navigation = page.waitForNavigation({ waitUntil: "domcontentloaded" });
      await page.locator("#kt_sign_up_submit").click();
      assert.equal((await registered).status(), 201);
      await navigation;
      assert.equal(new URL(page.url()).pathname, "/auth/login");
      assert.equal(writes.at(-1).privacyConsent, true);
      const member = await User.findOne({ email: "11@registration.invalid" }).select("+registrationConsent").lean();
      assert.equal(member.registrationConsent.source, "password");

      await go("/auth/register");
      await page.locator('[name="privacyConsent"]').click();
      const socialResponse = page.waitForResponse(response => response.url().endsWith("/api/auth/social/google/start"));
      const socialNavigation = page.waitForNavigation({ waitUntil: "domcontentloaded" });
      await page.locator('[data-social-provider="google"]').click();
      assert.equal((await socialResponse).status(), 200);
      await socialNavigation;
      assert.equal(socialStarts.at(-1).privacyConsent, true);
      assert.equal((await LoginFlow.findOne({ type: "oauth" }).sort({ createdAt: -1 }).lean()).privacyConsent, true);

      await go("/auth/register");
      await fill("stale");
      await page.locator('[name="privacyConsent"]').click();
      const adminContext = await browser.createBrowserContext();
      const adminPage = await adminContext.newPage();
      const session = await services.auth.createSession(admin, { get: () => "registration browser", ip: "127.0.0.1" });
      await adminPage.setCookie(...(await sessionCookies(base, session.token)), {
        name: "qit_cookie_consent",
        value: "v1_necessary",
        url: base
      });
      const adminUrl = base + "/admin?tab=site";
      await adminPage.goto(adminUrl, { waitUntil: "networkidle0" });
      await adminPage.waitForSelector("[data-registration-enabled]");
      const save = async () => {
        const response = adminPage.waitForResponse(
          r => r.url().endsWith("/api/admin/site-settings") && r.request().method() === "PUT"
        );
        await adminPage.locator('[data-site-settings-save="basic"]').click();
        const result = await response;
        assert.equal(result.status(), 200);
        await adminPage.waitForFunction(() => !document.querySelector('[data-site-settings-save="basic"]').disabled);
        return result.json();
      };
      assert.equal(await adminPage.$eval("[data-registration-enabled]", input => input.checked), true);
      await adminPage.locator("[data-registration-enabled]").click();
      assert.equal((await save()).data.registrationEnabled, false);
      await adminPage.goto(adminUrl, { waitUntil: "networkidle0" });
      await adminPage.waitForSelector("[data-registration-enabled]");
      assert.equal(await adminPage.$eval("[data-registration-enabled]", input => input.checked), false);

      const stale = page.waitForResponse(
        r => r.url().endsWith("/api/auth/register") && r.request().method() === "POST"
      );
      await page.locator("#kt_sign_up_submit").click();
      assert.equal((await stale).status(), 403);
      await page.waitForFunction(() => document.querySelector("#kt_sign_up_submit").disabled);
      assert.equal(await User.exists({ email: "stale@registration.invalid" }), null);
      await go("/auth/register");
      assert.ok(await page.$("[data-registration-closed]"));
      assert.equal(await page.$("#kt_sign_up_form"), null);
      await go("/auth/login");
      assert.equal(await page.$('a[href$="/auth/register"]'), null);
      assert.equal(
        await page.$eval('[data-social-provider="google"]', button => button.hidden),
        false,
        "existing members retain social sign-in"
      );

      await adminPage.locator("[data-registration-enabled]").click();
      assert.equal((await save()).data.registrationEnabled, true);
      await go("/auth/register");
      assert.equal(await page.$eval('[name="privacyConsent"]', input => input.checked), false);
      assert.deepEqual(errors, []);
      await adminContext.close();
    } finally {
      await browser?.close();
      limiter.reset();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      process.env.APP_URL = previousUrl;
    }
  }
);
