"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Config = require("../../models/Config"),
  services = require("../../services"),
  cache = require("../../services/cache"),
  cluster = require("../../services/realtimeCluster"),
  limiter = require("../../middleware/rateLimit");
test(
  "UI5 actual API-key/affiliate pages: scoped translations, copy consent, CSRF and cleanup",
  { timeout: 120000 },
  async () => {
    assert.match(
      process.env.MONGO_URI || "",
      /^mongodb:\/\/127\.0\.0\.1:(?:37239\/app_ci_ui5\?directConnection=true|27017\/app_ci(?:\?directConnection=true)?)$/
    );
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui5" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previous = process.env.APP_URL;
    let browser;
    try {
      await new Promise(r => server.once("listening", r));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_logo", value: "/media/logos/favicon.ico", type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const user = await User.create({
        name: "UI5 fixture",
        username: "ui5_copy_fixture",
        email: "ui5-copy@example.invalid",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, { get: () => "UI5 clipboard fixture", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const [lang, width, mode] of [
        ["vi", 390, "light"],
        ["en", 1280, "dark"]
      ]) {
        limiter.reset();
        const ctx = await browser.createBrowserContext();
        await ctx.overridePermissions(base, ["clipboard-read", "clipboard-write"]);
        const page = await ctx.newPage();
        await page.setViewport({ width, height: 900 });
        await page.evaluateOnNewDocument(x => localStorage.setItem("data-bs-theme", x), mode);
        await page.setCookie(
          ...(await sessionCookies(base, session.token)),
          { name: "lang", value: lang, url: base },
          { name: "qit_cookie_consent", value: "v1_necessary", url: base }
        );
        const errors = [],
          writes = [];
        page.on("pageerror", e => errors.push(e.message));
        await page.setRequestInterception(true);
        page.on("request", request => {
          if (request.method() === "POST" && request.url().endsWith("/api/auth/api-keys")) {
            writes.push({ body: JSON.parse(request.postData()), csrf: request.headers()["x-csrf-token"] });
            return request.respond({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify({ status: true, data: { key: "ui5-test-only-created-key" } })
            });
          }
          return request.continue();
        });
        await page.goto(base + "/profile?tab=security", { waitUntil: "networkidle0" });
        const submit = '[data-api-key-form] button[type="submit"]:not(:disabled)';
        await page.waitForSelector(submit);
        await page.locator("#api-key-name").fill("UI5 fixture key");
        const [created] = await Promise.all([
          page.waitForResponse(
            response => response.request().method() === "POST" && response.url().endsWith("/api/auth/api-keys")
          ),
          page.$eval(submit, button => button.form.requestSubmit(button))
        ]);
        assert.equal(created.status(), 200);
        await page.waitForSelector("[data-api-key-secret]:not([hidden])");
        assert.equal(writes.length, 1);
        assert.ok(writes[0].csrf);
        assert.equal(writes[0].body.name, "UI5 fixture key");
        const [confirm, adminOnly] = await page.evaluate(() => [
          App.t("ui_clipboard.secret_confirm"),
          App.t("database_explorer.title")
        ]);
        assert.notEqual(confirm, "ui_clipboard.secret_confirm");
        assert.equal(adminOnly, "database_explorer.title");
        await page.evaluate(() => document.querySelectorAll(".app-toast-close").forEach(b => b.click()));
        await page.locator("[data-ui-copy]").click();
        await page.waitForSelector(".swal2-show");
        assert.equal(
          await page.$eval(".swal2-container", el => el.textContent.includes("ui5-test-only-created-key")),
          false
        );
        await page.click(".swal2-confirm");
        await page.waitForSelector(".swal2-container", { hidden: true });
        await page.waitForFunction(() => !document.querySelector("[data-ui-copy]").disabled);
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "ui5-test-only-created-key");
        limiter.reset();
        await page.goto(base + "/affiliate", { waitUntil: "networkidle0" });
        await page.waitForSelector("[data-affiliate-link]");
        const link = await page.$eval("[data-affiliate-link]", el => el.value);
        await page.locator("[data-affiliate-link] + button").click();
        await page.waitForSelector(".app-toast-success");
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), link);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        assert.deepEqual(errors, []);
        await ctx.close();
      }
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(r => server.close(r));
      process.env.APP_URL = previous;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
