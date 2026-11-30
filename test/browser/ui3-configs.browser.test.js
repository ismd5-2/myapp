"use strict";
const { sessionCookies } = require("../helpers/core-client");

const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const ConfigChange = require("../../models/ConfigChange");
const AuditLog = require("../../models/AuditLog");
const services = require("../../services");
const cluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test(
  "UI3 Admin Configs: authenticated API first page is server paged, shared remote helper and cleanup on navigation",
  { timeout: 110000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    assert.ok(process.env.JWT_SECRET);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_config_pager" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const previousUrl = process.env.APP_URL;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" },
        { key: "table_presentation", value: { global: { mode: "scroll", batchSize: 10 } }, type: "object" },
        ...Array.from({ length: 27 }, (_, index) => ({
          key: "ui3_config_" + String(index + 1).padStart(2, "0"),
          value: "fixture " + String(index + 1),
          type: "string"
        }))
      ]);
      await services.config.load();
      services.realtime.init(server);
      const user = await User.create({
        name: "UI3 fixture",
        username: "ui3_configs_admin",
        email: "ui3-configs@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      await ConfigChange.create({
        actor: user._id,
        note: "UI3 configuration history fixture",
        keys: ["ui3_config_01"],
        encrypted: "opaque-fixture"
      });
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844 });
      const requests = [];
      const errors = [];
      page.on("request", req => {
        if (req.url().includes("/api/admin/configs/center/items?")) requests.push(req.url());
      });
      page.on("pageerror", error => {
        if (!error.message.includes("document is sandboxed")) errors.push(error.message);
      });
      const session = await services.auth.createSession(user, { get: () => "UI3 isolated browser", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
      await page.goto(base + "/admin?tab=configs", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-config-key]", { timeout: 20000 });
      const selector = "[data-admin-panel] table tbody";
      const first = await page.evaluate(
        sel => ({
          rows: document.querySelector(sel)?.children.length || 0,
          helper: typeof App.ui?.remoteTable,
          remote: document.querySelector(sel)?.closest("table")?.dataset.appInfiniteRemote,
          tableOverflow: document.documentElement.scrollWidth > innerWidth + 1
        }),
        selector
      );
      assert.equal(first.helper, "function");
      assert.equal(first.remote, "1");
      assert.equal(first.rows, 10, "API contract should only render a single first page of 10");
      assert.equal(first.tableOverflow, false);
      assert.ok(
        requests.some(url => url.includes("limit=10")),
        "first page must be fetched from cursor API"
      );
      // Scroll the table's own viewport.
      await page.$eval(selector, body => {
        const viewport = body.closest(".table-responsive");
        viewport.scrollTop = viewport.scrollHeight;
      });
      await page.waitForFunction(
        sel => document.querySelector(sel)?.children.length > 10,
        { timeout: 14000 },
        selector
      );
      const after = await page.evaluate(sel => document.querySelector(sel)?.children.length, selector);
      assert.ok(after > 10, "scrolling loads subsequent API pages");
      assert.ok(
        requests.every(url => new URL(url).searchParams.get("limit") === "10"),
        "every page remains bounded to ten records"
      );
      assert.ok(
        requests.some(url => url.includes("cursor=")),
        "next cursor is passed to API"
      );
      await page.locator('[data-admin-subtab="site"]').click();
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "site");
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 0);
      const tablesTab = '[data-site-settings-tab="tables"]';
      await page.waitForFunction(
        tab => document.querySelector(tab) && !document.querySelector(".page-loader.show"),
        {},
        tablesTab
      );
      await page.locator(tablesTab).click();
      await page.waitForFunction(
        tab => document.querySelector(tab)?.getAttribute("aria-selected") === "true",
        {},
        tablesTab
      );
      const settingsForm = "[data-table-presentation-form]";
      await page.waitForSelector(settingsForm);
      await page.select(settingsForm + ' select[name="scope"]', "tables:admin.configs");
      await page.select(settingsForm + ' select[name="mode"]', "page");
      await page.select(settingsForm + ' select[name="pageSize"]', "25");
      const save = page.waitForResponse(
        response => response.url().endsWith("/api/admin/table-presentation") && response.request().method() === "PUT"
      );
      await page.$eval(settingsForm, form => form.requestSubmit());
      assert.equal((await save).status(), 200);
      assert.equal(await AuditLog.countDocuments({ action: "table-presentation.update" }), 1);
      await page.goto(base + "/admin?tab=configs", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.querySelectorAll("[data-config-key]").length === 25);
      assert.ok(
        requests.some(url => {
          const params = new URL(url).searchParams;
          return params.get("page") === "1" && params.get("limit") === "25";
        })
      );
      await page.locator("[data-config-show-history]").click();
      await page.waitForFunction(() =>
        document
          .querySelector(".config-center-history-table tbody")
          ?.textContent.includes("UI3 configuration history fixture")
      );
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = previousUrl;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
