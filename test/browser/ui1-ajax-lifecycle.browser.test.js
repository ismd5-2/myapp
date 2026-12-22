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
const limiter = require("../../middleware/rateLimit");

test(
  "UI1: 20 real AJAX navigations remount a single component, retain shell and preserve auth fallback",
  { timeout: 180000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    assert.ok(process.env.JWT_SECRET);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui1_lifecycle" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const oldUrl = process.env.APP_URL;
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
        name: "UI1 Lifecycle",
        username: "ui1_lifecycle_fixture",
        email: "ui1-lifecycle@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, { get: () => "UI1 isolated fixture", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 390, height: 844 });
      await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
      await page.goto(base + "/app", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => App.ui && App.navigate && document.querySelector("#kt_app_content_container"));
      const first = await page.evaluate(() => {
        window.ui1Test = { mounted: 0, disposed: 0, events: 0 };
        window.ui1Boot = App;
        window.ui1Table = App.infiniteTable;
        window.ui1Remove = App.ui.register("ui1-test", {
          selector: "#kt_app_content_container",
          mount(element, ctx) {
            window.ui1Test.mounted++;
            ctx.listen(window, "ui1-test-ping", () => window.ui1Test.events++);
            return () => window.ui1Test.disposed++;
          }
        });
        return window.ui1Test.mounted;
      });
      assert.equal(first, 1);
      assert.equal(await page.evaluate(() => typeof App.infiniteTable), "function");
      await page.evaluate(() => {
        const table = document.createElement("table");
        table.id = "local-scroll-test";
        for (let i = 0; i < 15; i++) table.insertRow().insertCell().textContent = String(i);
        document.querySelector("#kt_app_content_container").append(table);
      });
      await page.waitForFunction(() => document.querySelectorAll("#local-scroll-test tr[hidden]").length === 5);
      for (let n = 0; n < 20; n++) {
        const route = n % 2 === 0 ? "/wallet" : "/app";
        limiter.reset();
        assert.equal(await page.evaluate(r => App.navigate(r), route), true, "AJAX navigation " + n);
        await page.waitForFunction(
          r => location.pathname === r && !document.querySelector(".page-loader.show"),
          {},
          route
        );
        const snapshot = await page.evaluate(() => {
          window.dispatchEvent(new Event("ui1-test-ping"));
          return {
            boot: window.ui1Boot === App,
            table: window.ui1Table === App.infiniteTable,
            tableScripts: document.querySelectorAll('script[src*="/js/table-scroll.js"]').length,
            url: location.pathname,
            ...window.ui1Test,
            scriptCount: document.querySelectorAll('script[src*="/js/ui-components.js"]').length,
            pageOverflow: document.documentElement.scrollWidth > innerWidth + 1
          };
        });
        assert.equal(snapshot.boot, true);
        assert.equal(snapshot.table, true);
        assert.equal(snapshot.tableScripts, 1);
        assert.equal(snapshot.url, route);
        assert.equal(snapshot.mounted, n + 2, "each AJAX replace must remount exactly once");
        assert.equal(snapshot.disposed, n + 1, "prior mount must clean up once");
        assert.equal(snapshot.events, n + 1, "no global listener duplication");
        assert.equal(snapshot.scriptCount, 1, "the global component script is never replayed");
        assert.equal(snapshot.pageOverflow, false);
      }
      assert.deepEqual(errors, []);
      await page.evaluate(() => window.ui1Remove());
      const final = await page.evaluate(() => ({ ...window.ui1Test }));
      assert.equal(final.disposed, final.mounted);
      await page.close();

      const anonymousContext = await browser.createBrowserContext();
      const stranger = await anonymousContext.newPage();
      await stranger.goto(base + "/admin", { waitUntil: "domcontentloaded" });
      assert.ok(stranger.url().includes("/auth/login"), "no auth still triggers native login fallback");
      await anonymousContext.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = oldUrl;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
