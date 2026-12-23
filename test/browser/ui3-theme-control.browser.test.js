"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services"),
  User = require("../../models/User");
test(
  "UI3 Metronic theme and Quick Search controls survive AJAX navigation",
  { timeout: 90000, skip: !process.env.UI3_COMPLETION_MONGO_URI && "dedicated UI3 fixture required" },
  async () => {
    assert.equal(process.env.UI3_COMPLETION_MONGO_URI, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    await mongoose.connect(process.env.UI3_COMPLETION_MONGO_URI, { dbName: "app_ci_ui3_theme40" });
    let server, browser;
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_language: "vi",
        site_theme: "light"
      });
      const user = await User.create({
        name: "Theme QA",
        username: "ui3_theme40",
        email: "theme40@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      const session = await services.auth.createSession(user, { get: () => "UI3 theme", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage(),
        errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.setViewport({ width: 1280, height: 850 });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/profile", { waitUntil: "networkidle0" });
      for (const path of ["/profile", "/wallet", "/profile"]) {
        if (new URL(page.url()).pathname !== path) await page.evaluate(path => App.navigate(path), path);
        await page.waitForFunction(
          path => location.pathname === path && !document.querySelector(".page-loader.show"),
          {},
          path
        );
        const searchToggle = "[data-global-search-toggle]";
        await page.locator(searchToggle).click();
        await page.waitForFunction(
          () => document.activeElement === document.querySelector("[data-global-search-input]")
        );
        await page.locator(searchToggle).click();
        const trigger = 'div:has(> [data-kt-element="theme-mode-menu"]) > [data-kt-menu-trigger]';
        await page.locator(trigger).click();
        const state = await page.evaluate(() => {
          const menu = document.querySelector('[data-kt-element="theme-mode-menu"]');
          return {
            shown: getComputedStyle(menu).display,
            instance: !!window.KTMenu?.getInstance(menu),
            handlers: typeof KTMenuHandlersInitialized === "undefined" ? null : KTMenuHandlersInitialized
          };
        });
        console.log(path, JSON.stringify(state));
        await page.waitForFunction(
          () => getComputedStyle(document.querySelector('[data-kt-element="theme-mode-menu"]')).display !== "none",
          { timeout: 5000 }
        );
        await page.locator('[data-kt-element="theme-mode-menu"] [data-kt-value="dark"]').click();
        await page.waitForFunction(() => document.documentElement.dataset.bsTheme === "dark");
        await page.locator(trigger).click();
        await page.locator('[data-kt-element="theme-mode-menu"] [data-kt-value="light"]').click();
        await page.waitForFunction(() => document.documentElement.dataset.bsTheme === "light");
      }
      await page.setViewport({ width: 320, height: 740 });
      await page.keyboard.press("/");
      await page.waitForSelector("#global-search-panel.show");
      assert.ok(
        await page.$eval("#global-search-panel", panel => {
          const rect = panel.getBoundingClientRect();
          return rect.left >= 0 && rect.right <= innerWidth && panel.scrollWidth <= panel.clientWidth;
        })
      );
      assert.ok(await page.$('#global-search-results a[href="/wallet"]'));
      await page.keyboard.press("ArrowDown");
      assert.equal(
        await page.$eval("#global-search-results", el => el.firstElementChild.getAttribute("aria-selected")),
        "true"
      );
      await page.keyboard.type("zzzzzzzzzz");
      await page.waitForSelector('[data-global-search-status][data-state="empty"]');
      assert.equal(await page.$("[data-global-search-result]"), null);
      await page.click("[data-global-search-clear]");
      assert.ok(await page.$('#global-search-results a[href="/wallet"]'));

      let failOnce = true;
      await page.setRequestInterception(true);
      page.on("request", request => {
        if (failOnce && new URL(request.url()).pathname === "/api/search") {
          failOnce = false;
          return request.abort();
        }
        return request.continue();
      });
      await page.keyboard.type("wallet");
      await page.waitForSelector("[data-global-search-retry]", { visible: true });
      await page.click("[data-global-search-retry]");
      await page.waitForSelector('#global-search-results a[href="/wallet"]');
      await page.keyboard.press("Escape");
      assert.equal(
        await page.$eval(
          "[data-global-search-toggle]",
          el => document.activeElement === el && el.getAttribute("aria-expanded") === "false"
        ),
        true
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
