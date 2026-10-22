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
  "browser admin modules lazy-load by tab, keep deep links and stay usable on mobile with grants",
  { timeout: 90000 },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_admin_modularization" });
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
      const [owner, reader] = await User.create([
        {
          name: "Admin modular owner",
          username: "admin_modular_owner",
          email: "admin-modular-owner@example.invalid",
          passwordHash: "unused",
          role: "admin",
          settings: { loginAlerts: false }
        },
        {
          name: "Admin modular reader",
          username: "admin_modular_reader",
          email: "admin-modular-reader@example.invalid",
          passwordHash: "unused",
          role: "user",
          permissions: { admin: ["users.read"] },
          settings: { loginAlerts: false }
        }
      ]);
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });

      const openAdmin = async (user, tab) => {
        const page = await browser.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const session = await services.auth.createSession(user, {
          get: () => "Admin modular browser",
          ip: "127.0.0.1"
        });
        await page.setCookie(
          { name: "auth_token", value: session.token, url: base, httpOnly: true },
          { name: "lang", value: "vi", url: base }
        );
        await page.goto(base + "/admin?tab=" + encodeURIComponent(tab), { waitUntil: "domcontentloaded" });
        await page.waitForNetworkIdle({ idleTime: 300 });
        return { page, errors };
      };

      const ownerView = await openAdmin(owner, "users");
      const page = ownerView.page;
      await page.waitForSelector("[data-admin-users-body]");
      const resources = async () =>
        page.evaluate(() => performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname));
      let loaded = await resources();
      assert.ok(loaded.includes("/js/admin.js"));
      assert.ok(loaded.includes("/js/admin/users.js"));
      assert.equal(loaded.includes("/js/admin/system.js"), false);
      assert.equal(loaded.includes("/js/admin/website.js"), false);
      assert.equal(new URL(page.url()).searchParams.get("tab"), "users");

      await page.locator('[data-admin-tab="site"]').click();
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "site");
      await page.waitForNetworkIdle({ idleTime: 300 });
      loaded = await resources();
      assert.ok(loaded.includes("/js/admin/website.js"));
      assert.ok(loaded.includes("/js/login-methods-admin.js"));
      assert.equal(loaded.includes("/js/admin/system.js"), false);
      assert.ok(await page.$('[data-admin-subtab="notifications"]'));
      assert.ok(await page.$('[data-admin-subtab="layout"]'));

      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
      const mobileTabs = await page.$eval('[role="tablist"]', element => {
        const style = getComputedStyle(element);
        return {
          flexWrap: style.flexWrap,
          overflowX: style.overflowX,
          viewport: document.documentElement.clientWidth,
          bodyWidth: document.body.scrollWidth
        };
      });
      assert.equal(mobileTabs.flexWrap, "nowrap");
      assert.ok(["auto", "scroll"].includes(mobileTabs.overflowX));
      assert.ok(mobileTabs.bodyWidth <= mobileTabs.viewport + 1);
      const tabState = await page.$eval('[data-admin-tab="site"]', element => ({
        role: element.getAttribute("role"),
        selected: element.getAttribute("aria-selected"),
        active: element.classList.contains("active"),
        oldButtonStyle: element.classList.contains("btn-primary")
      }));
      assert.deepEqual(tabState, { role: "tab", selected: "true", active: true, oldButtonStyle: false });
      await page.focus('[data-admin-subtab="site"]');
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "seo");
      await page.waitForSelector('[data-seo-tab="overview"]');
      assert.equal(await page.$eval('[data-admin-subtab="seo"]', el => el.getAttribute("aria-selected")), "true");
      assert.equal(await page.$eval('[data-seo-tab="overview"]', el => el.getAttribute("role")), "tab");
      await page.focus('[data-seo-tab="overview"]');
      await page.keyboard.press("ArrowRight");
      assert.equal(await page.$eval('[data-seo-tab="global"]', el => el.getAttribute("aria-selected")), "true");
      assert.equal(await page.$eval('[data-seo-pane="global"]', el => el.classList.contains("d-none")), false);
      assert.deepEqual(ownerView.errors, []);
      await page.close();

      const readerView = await openAdmin(reader, "users");
      await readerView.page.waitForSelector("[data-admin-users-body]");
      assert.equal(await readerView.page.$eval('[data-admin-tab="users"]', el => el.hidden), false);
      assert.equal(await readerView.page.$eval('[data-admin-tab="analytics"]', el => el.hidden), true);
      assert.equal(await readerView.page.$eval('[data-admin-tab="site"]', el => el.hidden), true);
      assert.equal(await readerView.page.$eval('[data-admin-tab="system"]', el => el.hidden), true);
      assert.equal(new URL(readerView.page.url()).searchParams.get("tab"), "users");
      assert.deepEqual(readerView.errors, []);
      await readerView.page.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      await realtimeCluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
