"use strict";
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const limiter = require("../../middleware/rateLimit");

test(
  "UI4 real register/profile forms preserve scoped i18n, CSRF, AJAX lifecycle and single submit",
  { timeout: 120000 },
  async () => {
    assert.match(
      process.env.MONGO_URI || "",
      /^mongodb:\/\/127\.0\.0\.1:(?:37219\/app_ci_ui4\?directConnection=true|27017\/app_ci(?:\?directConnection=true)?)$/
    );
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui4" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previous = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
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
        name: "UI4 fixture",
        username: "ui4_fixture",
        email: "ui4@example.invalid",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, { get: () => "UI4 isolated fixture", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = modalEditorInteractions(await browser.newPage());
      await page.setViewport({ width: 390, height: 844 });
      const errors = [],
        writes = [];
      page.on("pageerror", e => errors.push(e.message));
      page.on("console", m => {
        if (m.type() === "error") console.log("BROWSER ERROR", m.text());
      });
      await page.setRequestInterception(true);
      page.on("request", request => {
        if (request.method() === "POST" && request.url().endsWith("/api/auth/register")) {
          writes.push({
            url: request.url(),
            body: JSON.parse(request.postData()),
            csrf: request.headers()["x-csrf-token"]
          });
          return request.respond({
            status: 400,
            contentType: "application/json",
            body: JSON.stringify({ status: false, message: "UI4 fixture: no account is created" })
          });
        }
        return request.continue();
      });
      for (const lang of ["vi", "en"]) {
        limiter.reset();
        await page.setCookie({ name: "lang", value: lang, url: base });
        await page.goto(base + "/auth/register", { waitUntil: "networkidle0" });
        await page.waitForFunction(() => App.forms && document.querySelector('[role="meter"]'));
        const start = writes.length;
        await page.evaluate(() => document.querySelector("#kt_sign_up_form").requestSubmit());
        await page.waitForSelector('[aria-invalid="true"]');
        assert.equal(writes.length, start, "invalid form must not reach API");
        assert.equal(await page.evaluate(() => document.activeElement.name), "username");
        const [required, adminOnly] = await page.evaluate(() => [
          App.t("ui_forms.required"),
          App.t("database_explorer.title")
        ]);
        assert.notEqual(required, "ui_forms.required");
        assert.equal(adminOnly, "database_explorer.title");
        await page.evaluate(() => {
          const form = document.querySelector("#kt_sign_up_form");
          for (const [name, value] of Object.entries({
            username: "ui4_signup",
            email: "ui4-signup@example.invalid",
            password: "Example123!",
            "confirm-password": "Example123!"
          })) {
            form.elements.namedItem(name).value = value;
            form.elements.namedItem(name).dispatchEvent(new Event("input", { bubbles: true }));
          }
          for (const checkbox of form.querySelectorAll('input[type="checkbox"]')) checkbox.checked = true;
          form.requestSubmit(form.querySelector('[type="submit"]'));
          form.requestSubmit(form.querySelector('[type="submit"]'));
        });
        await page.waitForFunction(
          () => document.querySelector(".app-toast") || !document.querySelector('[aria-invalid="true"]')
        );
        await new Promise(resolve => setTimeout(resolve, 150));
        assert.equal(writes.length, start + 1);
        assert.ok(writes.at(-1).csrf);
        assert.equal(writes.at(-1).body.username, "ui4_signup");
      }
      assert.equal(await User.countDocuments({ username: "ui4_signup" }), 0);
      await page.setCookie(...(await sessionCookies(base, session.token)));
      limiter.reset();
      await page.goto(base + "/profile", { waitUntil: "networkidle0" });
      await page.waitForSelector("[data-profile-form][data-ui-validate]");
      const original = await page.evaluate(() => ({
        app: !!App.forms,
        count: document.querySelectorAll('script[src*="/js/ui-forms.js"]').length
      }));
      assert.deepEqual(original, { app: true, count: 1 });
      for (let i = 0; i < 4; i++) {
        limiter.reset();
        assert.equal(
          await page
            .evaluate(async () => ({ result: await App.navigate("/profile?tab=security"), url: location.href }))
            .then(x => {
              console.log("NAV RESULT", x);
              return x.result;
            }),
          true
        );
        limiter.reset();
        assert.equal(await page.evaluate(() => App.navigate("/profile?tab=info")), true);
        await page.waitForSelector("[data-profile-form]");
        assert.equal(await page.evaluate(() => document.querySelectorAll('script[src*="/js/ui-forms.js"]').length), 1);
        assert.equal(
          await page.evaluate(async () => {
            const form = document.querySelector("[data-profile-form]");
            form.elements.namedItem("name").value = "";
            return App.forms.validate(form);
          }),
          false
        );
        assert.equal(
          await page.$eval('[data-profile-form] input[name="name"]', el => el.getAttribute("aria-invalid")),
          "true"
        );
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        await page.evaluate(() => {
          const f = document.querySelector("[data-profile-form]");
          f.elements.namedItem("name").value = f.dataset.originalName;
        });
      }
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = previous;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
