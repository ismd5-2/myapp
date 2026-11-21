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
const realtimeCluster = require("../../services/realtimeCluster");
const limiter = require("../../middleware/rateLimit");
const fs = require("node:fs");

test(
  "N4 protected real-server navigation: responsive vi/en themes, history, drafts and grants",
  { timeout: 600000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_navigation_n4_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" }
      ]);
      await services.config.load();
      const users = await User.create([
        {
          name: "N4 Admin",
          username: "n4_admin",
          email: "n4_admin@example.invalid",
          passwordHash: "unused",
          role: "admin",
          settings: { loginAlerts: false }
        },
        {
          name: "N4 Reader",
          username: "n4_reader",
          email: "n4_reader@example.invalid",
          passwordHash: "unused",
          role: "user",
          permissions: { admin: ["users.read"] },
          settings: { loginAlerts: false }
        },
        {
          name: "N4 Owner",
          username: "n4_owner",
          email: "n4_owner@example.invalid",
          passwordHash: "unused",
          role: "user",
          settings: { loginAlerts: false }
        }
      ]);
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      async function open(user, width, lang, theme, path = "/app") {
        limiter.reset();
        await services.config.set("site_theme", theme);
        const page = await browser.newPage();
        await page.setViewport({ width, height: 844, deviceScaleFactor: 1 });
        await page.evaluateOnNewDocument(theme => {
          if (window !== window.top) return;
          window.n4Document = Math.random();
          localStorage.setItem("data-bs-theme", theme);
        }, theme);
        const session = await services.auth.createSession(user, { get: () => "N4 browser", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + path, { waitUntil: "networkidle0" });
        await page.waitForFunction(() => typeof App.navigate === "function");
        await page.evaluate(() => {
          window.n4Shell = [
            document.querySelector("#kt_app_header"),
            document.querySelector("#kt_app_sidebar"),
            document.querySelector("[data-mobile-bottom-nav]")
          ];
        });
        assert.equal(
          await page.$eval("[data-mobile-bottom-nav]", el => Number(el.dataset.mobileNavCount)),
          user.role === "admin" ? 5 : 4
        );
        assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
        return page;
      }
      async function navigate(page, path, selector) {
        limiter.reset();
        const boot = await page.evaluate(() => window.n4Document);
        await page.evaluate(path => App.navigate(path), path);
        await page.waitForSelector(selector);
        await page.waitForFunction(() => !document.querySelector(".page-loader")?.classList.contains("show"));
        assert.equal(await page.evaluate(() => window.n4Document), boot, path + " must retain document");
        assert.equal(
          await page.evaluate(() =>
            window.n4Shell.every(
              (el, i) =>
                el ===
                [
                  document.querySelector("#kt_app_header"),
                  document.querySelector("#kt_app_sidebar"),
                  document.querySelector("[data-mobile-bottom-nav]")
                ][i]
            )
          ),
          true
        );
        assert.equal(
          await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1),
          true,
          path + " overflow"
        );
      }
      for (const width of [320, 390, 1280])
        for (const lang of ["vi", "en"])
          for (const theme of ["light", "dark"]) {
            const page = await open(users[2], width, lang, theme);
            const errors = [];
            page.on("pageerror", e => errors.push(e.message));
            for (const [path, selector] of [
              ["/wallet", "[data-wallet-balance]"],
              ["/wallet/deposits", "[data-deposit-page]"],
              ["/shop?tab=cart", "[data-shop-tab=cart]"],
              ["/shop?tab=orders", "[data-shop-tab=orders]"],
              ["/affiliate", "[data-affiliate-page]"],
              ["/app", "[data-mobile-dashboard]"]
            ])
              await navigate(page, path, selector);
            assert.deepEqual(errors, [], width + "/" + lang + "/" + theme);
            await page.close();
            const admin = await open(users[0], width, lang, theme, "/admin?tab=users");
            const adminErrors = [];
            admin.on("pageerror", e => adminErrors.push(e.message));
            for (const tab of ["users", "analytics", "site", "seo", "core", "health", "mobileApp", "addons"]) {
              await navigate(admin, "/admin?tab=" + tab, "[data-admin-root]");
              await admin.waitForFunction(
                tab => document.querySelector("[data-admin-root]")?.dataset.adminView === tab,
                {},
                tab
              );
              assert.equal(await admin.evaluate(() => document.documentElement.getAttribute("data-bs-theme")), theme);
              if (process.env.N4_EVIDENCE_DIR && tab === "site" && lang === "vi" && theme === "dark") {
                fs.mkdirSync(process.env.N4_EVIDENCE_DIR, { recursive: true });
                await admin.screenshot({ path: process.env.N4_EVIDENCE_DIR + "/" + width + "-vi-dark-site.png" });
              }
            }
            assert.deepEqual(adminErrors, [], width + "/" + lang + "/" + theme + " admin");
            await admin.close();
          }
      const page = await open(users[0], 390, "vi", "dark", "/admin?tab=users");
      const adminReady = tab =>
        page.waitForFunction(tab => document.querySelector("[data-admin-root]")?.dataset.adminView === tab, {}, tab);
      await adminReady("users");
      for (const tab of ["analytics", "site", "seo", "core", "mobileApp", "addons", "users"]) {
        await navigate(page, "/admin?tab=" + tab, "[data-admin-root]");
        await adminReady(tab);
      }
      await page.click("[data-admin-mobile-toggle]");
      await page.waitForSelector("[data-admin-mobile-drawer].show");
      const siteLink = '[data-admin-mobile-view="site"]';
      await page.$eval(siteLink, link => (link.closest("details").open = true));
      await page.click(siteLink);
      await adminReady("site");
      const siteInput = '[data-site-settings-pane="basic"] input[type="text"]';
      await page.waitForSelector(siteInput);
      await page.type(siteInput, " N4 draft");
      await page.evaluate(() => {
        window.n4Pending = App.navigate("/wallet");
      });
      await page.waitForSelector(".swal2-cancel");
      await page.click(".swal2-cancel");
      await page.evaluate(() => window.n4Pending);
      assert.equal(new URL(page.url()).searchParams.get("tab"), "site");
      assert.match(await page.$eval(siteInput, el => el.value), /N4 draft/);
      await page.evaluate(() => {
        window.n4Pending = App.navigate("/admin?tab=users");
      });
      await page.waitForSelector(".swal2-confirm");
      await page.click(".swal2-confirm");
      await page.evaluate(() => window.n4Pending);
      await adminReady("users");
      await page.goBack();
      await adminReady("site");
      await page.goForward();
      await adminReady("users");
      await page.reload({ waitUntil: "networkidle0" });
      await adminReady("users");
      await page.close();
      const reader = await open(users[1], 320, "en", "light", "/admin?tab=users");
      await reader.waitForSelector("[data-admin-users-body]");
      assert.equal(await reader.$eval('[data-admin-tab="site"]', el => el.hidden), true);
      assert.equal(await reader.evaluate(async () => (await fetch("/api/admin/site-settings")).status), 403);
      await reader.close();
      const owner = await open(users[2], 390, "en", "light", "/shop?tab=cart");
      const ownerBoot = await owner.evaluate(() => window.n4Document);
      await owner.waitForSelector('[data-shop-tab="cart"][aria-selected="true"]');
      assert.equal(
        await owner.$eval('[data-shop-tab="cart"]', el => el.getAttribute("aria-selected") === "true"),
        true
      );
      await owner.click('[data-shop-tab="catalog"]');
      await owner.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "catalog");
      await owner.goBack();
      await owner.waitForSelector('[data-shop-tab="cart"][aria-selected="true"]');
      for (const path of ["/wallet", "/shop", "/affiliate", "/app", "/wallet", "/app"]) {
        await navigate(
          owner,
          path,
          path === "/app"
            ? "[data-mobile-dashboard]"
            : path === "/wallet"
              ? "[data-wallet-page]"
              : path === "/shop"
                ? "[data-shop-page]"
                : "[data-affiliate-page]"
        );
        const listeners = await owner.evaluate(() =>
          ["wallet:changed", "deposit:changed", "shop:changed", "affiliate:changed"].map(
            event => App.socket?.listeners(event).length || 0
          )
        );
        assert.ok(
          listeners.every(count => count <= 1),
          "page socket listeners must not accumulate: " + listeners
        );
      }
      await owner.evaluate(() => {
        const a = document.createElement("a");
        a.href = "/wallet?from=dynamic#kt_app_content_container";
        a.id = "n4-dynamic";
        a.textContent = "wallet";
        document.querySelector("#kt_app_content_container").append(a);
        a.click();
      });
      await owner.waitForSelector("[data-wallet-page]");
      assert.equal(await owner.evaluate(() => window.n4Document), ownerBoot);
      await owner.evaluate(() => document.querySelector('[data-mobile-tab="home"]').click());
      await owner.waitForSelector("[data-mobile-dashboard]");
      assert.equal(await owner.evaluate(() => window.n4Document), ownerBoot);
      await owner.evaluate(() => document.querySelector('#kt_app_sidebar a[href="/wallet"]').click());
      await owner.waitForSelector("[data-wallet-page]");
      await owner.evaluate(() => document.querySelector('#kt_app_header a[href="/shop"]').click());
      await owner.waitForSelector("[data-shop-page]");
      assert.equal(await owner.evaluate(() => window.n4Document), ownerBoot);
      limiter.reset();
      await require("../../models/AuthSession").updateMany({ user: users[2]._id }, { $set: { revokedAt: new Date() } });
      const expired = owner.waitForNavigation({ waitUntil: "domcontentloaded" });
      await owner.evaluate(() => App.navigate("/wallet"));
      await expired;
      assert.notEqual(await owner.evaluate(() => window.n4Document), ownerBoot);
      assert.match(new URL(owner.url()).pathname, /login/);
      await owner.close();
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
