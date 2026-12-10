"use strict";
const { sessionCookies } = require("../helpers/core-client");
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

test(
  "UI3 wallets: real server page/limit/search, second page on scroll and search reset",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_wallets" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previous = process.env.APP_URL;
    let browser;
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
        {
          key: "table_presentation",
          value: { tables: { "admin.wallets": { mode: "scroll", batchSize: 10 } } },
          type: "object"
        }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const admin = await User.create({
        name: "UI3 Wallets Administrator",
        username: "ui3_wallet_admin",
        email: "wallet-admin-ui3@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      await User.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          name: "UI3 wallet fixture " + String(i + 1).padStart(2, "0"),
          username: "ui3_wallet_" + String(i + 1).padStart(2, "0"),
          email: "ui3-" + (i + 1) + "@example.invalid",
          passwordHash: "unused",
          role: "user",
          settings: { loginAlerts: false }
        }))
      );
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      const requests = [];
      page.on("pageerror", error => {
        if (!error.message.includes("document is sandboxed")) errors.push(error.message);
      });
      page.on("request", request => {
        if (request.url().includes("/api/admin/wallets?")) requests.push(request.url());
      });
      await page.setViewport({ width: 390, height: 690 });
      const session = await services.auth.createSession(admin, { get: () => "UI3 wallets fixture", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=wallets", { waitUntil: "domcontentloaded" });
      const row = "[data-wallet-user]";
      await page.waitForSelector(row);
      const first = await page.evaluate(
        sel => ({
          count: document.querySelectorAll(sel).length,
          managed: !!document.querySelector('[data-table-id="admin.wallets"]'),
          ui: typeof App.ui.dataTable
        }),
        row
      );
      assert.equal(first.ui, "function");
      assert.equal(first.managed, true);
      assert.ok(first.count >= 10 && first.count <= 20, "initial viewport auto-prefetch may start second page");
      assert.ok(requests.some(url => url.includes("page=1") && url.includes("limit=10")));

      await page.$eval(row, element => {
        const viewport = element.closest(".table-responsive");
        viewport.scrollTop = viewport.scrollHeight;
      });
      await page.waitForFunction(() => document.querySelectorAll("[data-wallet-user]").length > 10, { timeout: 14000 });
      assert.ok(
        requests.some(url => url.includes("page=2")),
        "second page must be requested from API"
      );

      await page.$eval("[data-admin-panel] form input[type=search]", el => {
        el.value = "ui3_wallet_26";
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.$eval("[data-admin-panel] form input[type=search]", el => el.closest("form").requestSubmit());
      await page.waitForFunction(
        () => {
          const input = document.querySelector("[data-admin-panel] form input[type=search]");
          const rows = document.querySelectorAll("[data-wallet-user]");
          return input?.value === "ui3_wallet_26" && rows.length === 1 && rows[0].textContent.includes("ui3-26@");
        },
        { timeout: 14000 }
      );
      assert.ok(requests.some(url => url.includes("page=1") && url.includes("search=ui3_wallet_26")));
      const final = await page.evaluate(() => ({
        count: document.querySelectorAll("[data-wallet-user]").length,
        managed: !!document.querySelector('[data-table-id="admin.wallets"]'),
        overflow: document.documentElement.scrollWidth > innerWidth + 1
      }));
      assert.equal(final.count, 1);
      assert.equal(final.managed, true);
      assert.equal(final.overflow, false);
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
