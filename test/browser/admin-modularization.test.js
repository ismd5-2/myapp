const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const EmailLog = require("../../models/EmailLog");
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
        await page.setViewport({ width: 1280, height: 850 });
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const session = await services.auth.createSession(user, {
          get: () => "Admin modular browser",
          ip: "127.0.0.1"
        });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
        await page.goto(base + "/admin?tab=" + encodeURIComponent(tab), { waitUntil: "domcontentloaded" });
        await page.waitForNetworkIdle({ idleTime: 300 });
        return { page, errors };
      };

      const publicPage = await browser.newPage();
      const publicAdminAssets = [];
      publicPage.on("request", request => {
        if (request.url().includes("/api/admin/assets/")) publicAdminAssets.push(request.url());
      });
      await publicPage.goto(base + "/", { waitUntil: "domcontentloaded" });
      assert.deepEqual(publicAdminAssets, []);
      await publicPage.close();

      const ownerView = await openAdmin(owner, "users");
      const page = ownerView.page;
      await page.waitForSelector("[data-admin-users-body]");
      const resources = async () =>
        page.evaluate(() => performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname));
      let loaded = await resources();
      assert.ok(loaded.includes("/api/admin/assets/js/admin.js"));
      assert.ok(loaded.includes("/api/admin/assets/js/admin/users.js"));
      assert.equal(loaded.includes("/api/admin/assets/js/admin/system.js"), false);
      assert.equal(loaded.includes("/api/admin/assets/js/admin/website.js"), false);
      assert.equal(new URL(page.url()).searchParams.get("tab"), "users");

      // The desktop shell expands its sidebar on hover, including when a new page starts at (0, 0).
      await page.mouse.move(1279, 1);
      await page.waitForFunction(() => {
        const site = document.querySelector('[data-admin-tab="site"]');
        if (!site) return false;
        const { x, y, width, height } = site.getBoundingClientRect();
        return site.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      await page.locator('[data-admin-tab="site"]').click();
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "site");
      await page.waitForNetworkIdle({ idleTime: 300 });
      loaded = await resources();
      assert.equal(loaded.filter(src => src === "/api/admin/assets/js/admin.js").length, 1);
      assert.equal(loaded.filter(src => src === "/api/auth/admin-access/status").length, 2);
      assert.ok(loaded.includes("/api/admin/assets/js/admin/website.js"));
      assert.ok(loaded.includes("/api/admin/assets/js/admin/website-settings.js"));
      assert.ok(!loaded.includes("/api/admin/assets/js/admin/website-notifications.js"));
      assert.ok(!loaded.includes("/api/admin/assets/js/document-studio.js"));
      assert.ok(loaded.includes("/api/admin/assets/js/login-methods-admin.js"));
      assert.equal(loaded.includes("/api/admin/assets/js/admin/system.js"), false);
      assert.ok(await page.$('[data-admin-subtab="notifications"]'));
      assert.ok(await page.$('[data-admin-subtab="layout"]'));

      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
      await page.click("[data-admin-mobile-toggle]");
      await page.waitForSelector("[data-admin-mobile-drawer].show");
      const mobileTabs = await page.$eval("[data-admin-mobile-drawer] nav", element => {
        const selected = element.querySelector('[aria-current="page"]');
        return {
          view: selected?.dataset.adminMobileView,
          groupOpen: selected?.closest("details")?.open,
          overflowY: getComputedStyle(element).overflowY,
          viewport: document.documentElement.clientWidth,
          bodyWidth: document.body.scrollWidth
        };
      });
      assert.equal(mobileTabs.view, "site");
      assert.equal(mobileTabs.groupOpen, true);
      assert.ok(["auto", "scroll"].includes(mobileTabs.overflowY));
      assert.ok(mobileTabs.bodyWidth <= mobileTabs.viewport + 1);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".offcanvas-backdrop"));
      // A success toast must never consume a subsequent click on an adjacent control.
      const toastPoint = await page.evaluate(() => {
        const target = document.createElement("button");
        target.textContent = "UI2 test control";
        target.dataset.ui2ToastTarget = "1";
        Object.assign(target.style, {
          position: "fixed",
          top: "16px",
          right: "16px",
          width: "calc(100vw - 32px)",
          height: "80px",
          zIndex: "19999"
        });
        window.ui2ToastClicks = 0;
        target.addEventListener("click", () => window.ui2ToastClicks++);
        document.body.append(target);
        const box = App.toast("UI2 smoke toast");
        const rect = box.querySelector(".toast-body").getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      await page.mouse.click(toastPoint.x, toastPoint.y);
      assert.equal(await page.evaluate(() => window.ui2ToastClicks), 1, "toast message is click-through");
      await page.locator(".app-toast-close").click();
      await page.evaluate(() => document.querySelector("[data-ui2-toast-target]")?.remove());
      for (const width of [320, 390, 1280]) {
        await page.setViewport({ width, height: 850 });
        const size = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          width: innerWidth
        }));
        assert.ok(size.scrollWidth <= size.width + 1, "Admin tabs should not overflow viewport " + width);
      }
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
      const themeColors = await page.evaluate(() => {
        const read = () => getComputedStyle(document.documentElement).getPropertyValue("--bs-body-bg").trim();
        document.documentElement.setAttribute("data-bs-theme", "light");
        const light = read();
        document.documentElement.setAttribute("data-bs-theme", "dark");
        const dark = read();
        document.documentElement.setAttribute("data-bs-theme", "light");
        return { light, dark, ktDrawer: typeof window.KTDrawer, ktMenu: typeof window.KTMenu };
      });
      assert.notEqual(themeColors.light.toLowerCase(), themeColors.dark.toLowerCase(), "Metronic dark/light tokens");
      assert.equal(themeColors.ktDrawer, "function");
      assert.equal(themeColors.ktMenu, "function");
      await page.locator("#kt_app_sidebar_mobile_toggle").click();
      await page.waitForFunction(() => document.querySelector("#kt_app_sidebar")?.classList.contains("drawer-on"));
      await page.evaluate(() => KTDrawer.getInstance(document.querySelector("#kt_app_sidebar"))?.hide());
      await page.waitForFunction(() => !document.querySelector("#kt_app_sidebar")?.classList.contains("drawer-on"));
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
      await EmailLog.create({
        status: "sent",
        transportOutcome: "accepted",
        to: ["recipient@example.invalid"],
        subject: "Admin history fixture"
      });
      for (let visit = 0; visit < 2; visit++) {
        const loadedEmails = page.waitForResponse(response => new URL(response.url()).pathname === "/api/admin/emails");
        await page.evaluate(() => App.navigate("/admin?tab=emails"));
        const status = (await loadedEmails).status();
        assert.ok(status === 200 || (visit === 1 && status === 304), "Unexpected email response " + status);
        await page.waitForSelector("[data-email-rows] [data-email-id]");
        assert.match(await page.$eval("[data-email-rows]", body => body.textContent), /Admin history fixture/);
        assert.equal(await page.$$eval("[data-email-rows]", rows => rows.length), 1);
        await page.evaluate(() => App.navigate("/admin?tab=users"));
        await page.waitForSelector("[data-admin-users-body]");
        assert.equal(await page.$("[data-email-rows]"), null);
      }
      const scripts = await resources();
      assert.ok(scripts.includes("/api/admin/assets/js/admin/system.js"));
      for (const tab of ["cron", "backups", "journals"])
        assert.ok(!scripts.includes("/api/admin/assets/js/admin/system-" + tab + ".js"), tab);
      const emailAssets = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .filter(entry => new URL(entry.name).pathname === "/api/admin/assets/js/admin-email.js")
          .map(entry => {
            const params = new URL(entry.name).searchParams;
            return { type: entry.initiatorType, dictionary: params.has("scope"), versioned: params.has("v") };
          })
      );
      assert.equal(emailAssets.filter(item => item.type === "script" && item.versioned).length, 1);
      assert.equal(emailAssets.filter(item => item.type === "fetch" && item.dictionary).length, 1);
      assert.equal(emailAssets.length, 2);
      assert.equal((await resources()).filter(path => path === "/api/admin/assets/js/admin.js").length, 1);
      const search = "[data-admin-feature-search] input";
      const results = "#admin-feature-results";
      await page.setViewport({ width: 320, height: 740 });
      await page.click(search);
      assert.ok(await page.$(results + ' [role="option"][href="/admin?tab=site"]'));
      await page.keyboard.press("ArrowUp");
      assert.equal(await page.$eval(results, el => el.lastElementChild.getAttribute("aria-selected")), "true");
      await page.keyboard.press("Escape");
      assert.equal(await page.$eval(search, el => el.getAttribute("aria-expanded")), "false");
      await page.keyboard.type("vi nguoi dung");
      await page.keyboard.press("ArrowDown");
      assert.equal(
        await page.$eval(search, el =>
          document.getElementById(el.getAttribute("aria-activedescendant"))?.getAttribute("href")
        ),
        "/admin?tab=wallets"
      );
      assert.ok(
        await page.$eval(
          results,
          el => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth
        )
      );
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "wallets");
      assert.deepEqual(ownerView.errors, []);
      await page.close();

      const readerView = await openAdmin(reader, "users");
      assert.equal(
        await readerView.page.evaluate(async () => (await fetch("/api/admin/assets/js/admin/code-editor.js")).status),
        403
      );
      for (const name of [
        "admin/code-editor-preview",
        "core-storage-view",
        "admin/system-cron",
        "admin/website-settings",
        "core-platform-storage",
        "studio-pages"
      ]) {
        assert.equal(
          await readerView.page.evaluate(
            async name => (await fetch("/api/admin/assets/js/" + name + ".js")).status,
            name
          ),
          403
        );
      }
      await readerView.page.waitForSelector("[data-admin-users-body]");
      assert.equal(await readerView.page.$eval('[data-admin-tab="users"]', el => el.hidden), false);
      assert.equal(await readerView.page.$eval('[data-admin-tab="analytics"]', el => el.hidden), true);
      assert.equal(await readerView.page.$eval('[data-admin-tab="site"]', el => el.hidden), true);
      assert.equal(await readerView.page.$eval('[data-admin-tab="system"]', el => el.hidden), true);
      await readerView.page.click(search);
      assert.equal(await readerView.page.$(results + ' a[href="/admin?tab=site"]'), null);
      for (const [translation, allowed] of [
        ["admin.users", true],
        ["admin.configs", false]
      ]) {
        await readerView.page.$eval(
          search,
          (input, key) => {
            input.value = App.t(key);
            input.dispatchEvent(new Event("input", { bubbles: true }));
          },
          translation
        );
        assert.equal(Boolean(await readerView.page.$(results + ' a[href="/admin?tab=users"]')), allowed);
        assert.equal(await readerView.page.$(results + ' a[href="/admin?tab=configs"]'), null);
      }
      await readerView.page.click("[data-admin-feature-search] .nav-search-clear");
      assert.equal(await readerView.page.$eval(search, el => el.value), "");
      assert.ok(await readerView.page.$(results + ' a[href="/admin?tab=users"]'));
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
