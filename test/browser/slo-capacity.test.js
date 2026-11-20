const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const realtimeCluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test(
  "browser SLO/capacity dashboard lazy-loads, renders realtime metrics and stays usable on mobile",
  { timeout: 90000 },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_slo_capacity" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      await Config.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" }
      ]);
      await services.config.load();
      await services.sloCapacity.init();
      const owner = await User.create({
        name: "SLO owner",
        username: "slo_capacity_owner",
        email: "slo-capacity-owner@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const session = await services.auth.createSession(owner, { get: () => "SLO browser", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
      await page.goto(base + "/admin?tab=capacity", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() =>
        document.querySelector("[data-admin-panel]")?.textContent.includes("SLO, hiệu năng & công suất")
      );
      await page.waitForNetworkIdle({ idleTime: 300 });

      const loaded = await page.evaluate(() =>
        performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname)
      );
      assert.ok(loaded.includes("/api/admin/assets/js/admin/system.js"));
      assert.ok(loaded.includes("/api/admin/assets/js/slo-capacity.js"));
      assert.equal(loaded.includes("/api/admin/assets/js/system-health.js"), false);
      assert.equal(new URL(page.url()).searchParams.get("tab"), "capacity");
      assert.ok(await page.$('[data-admin-subtab="capacity"]'));
      assert.equal(await page.$$eval("[data-slo-groups] tr", rows => rows.length), 8);
      assert.equal(await page.$eval("[data-capacity-settings] input", input => input.disabled), false);

      const api = await page.evaluate(async () => (await App.request("/api/admin/system/capacity?hours=24")).data);
      assert.equal(api.windowMinutes, 15);
      assert.ok(api.slo.auth);
      assert.ok(api.slo.adminApi);
      for (const group of ["publicPages", "bffWeb", "bffMobile", "bffAdmin", "webhooks", "jobs"])
        assert.ok(api.slo[group], group);
      assert.ok(api.capacity.mongodb);
      assert.ok(api.capacity.redis);
      assert.equal(api.cluster.activeNodes, 1);
      assert.equal(api.cluster.latencyMethod, "histogram-upper-bound");
      assert.equal(await page.$$eval("[data-cluster-nodes] tr", rows => rows.length), 1);
      assert.ok(await page.$('[data-setting="capacity.processCpuPct"]'));

      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
      const geometry = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        bodyWidth: document.body.scrollWidth,
        settingsVisible: Boolean(document.querySelector("[data-capacity-settings]"))
      }));
      assert.ok(geometry.bodyWidth <= geometry.viewport + 1);
      assert.equal(geometry.settingsVisible, true);
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      services.sloCapacity.stop();
      await realtimeCluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
