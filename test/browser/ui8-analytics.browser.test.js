"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services"),
  Config = require("../../models/Config"),
  User = require("../../models/User");

test("analytics chart follows theme, reduced motion and view cleanup", { timeout: 90000 }, async () => {
  assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui8_analytics" });
  await mongoose.connection.dropDatabase();
  let server, browser;
  try {
    server = createApp().listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    process.env.APP_URL = base;
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "single_login_session", value: false, type: "boolean" },
      { key: "site_url", value: base, type: "string" }
    ]);
    await services.config.load();
    services.realtime.init(server);
    const user = await User.create({
      name: "UI8",
      username: "ui8_test",
      email: "ui8@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const session = await services.auth.createSession(user, { get: () => "UI8 browser", ip: "127.0.0.1" });
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage(),
      errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewport({ width: 390, height: 844 });
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await page.evaluateOnNewDocument(() => {
      if (window === window.top) localStorage.setItem("data-bs-theme", "dark");
    });
    await page.setCookie(...(await sessionCookies(base, session.token)));
    await page.goto(base + "/admin?tab=users", { waitUntil: "networkidle0" });
    await page.waitForSelector("[data-presence-user-id]");
    const userIcons = await page.evaluate(() =>
      ["ki-people", "ki-wifi", "ki-shield-tick", "ki-lock", "ki-magnifier"].map(name => {
        const icon = document.querySelector(".ki-solid." + name);
        return (
          !!icon &&
          icon.getAttribute("aria-hidden") === "true" &&
          !["none", "normal"].includes(getComputedStyle(icon, "::before").content)
        );
      })
    );
    assert.deepEqual(userIcons, [true, true, true, true, true]);
    await page.evaluate(() => {
      window.ui8ThemeUpdates = [];
      const Original = window.ApexCharts;
      window.ApexCharts = class extends Original {
        constructor(el, options) {
          super(el, options);
          window.ui8InitialChart = options;
        }
        updateOptions(options, ...args) {
          if (options.theme) window.ui8ThemeUpdates.push(options.theme.mode);
          return super.updateOptions(options, ...args);
        }
      };
    });
    assert.equal(await page.evaluate(() => App.navigate("/admin?tab=analytics")), true);
    await page.waitForFunction(() => window.ui8InitialChart && document.querySelector(".apexcharts-canvas"));
    const icons = await page.evaluate(() =>
      [...document.querySelectorAll(".symbol-label .ki-solid")].map(icon => ({
        hidden: icon.getAttribute("aria-hidden"),
        glyph: getComputedStyle(icon, "::before").content
      }))
    );
    assert.equal(icons.length, 5);
    assert.ok(icons.every(icon => icon.hidden === "true" && icon.glyph !== "none" && icon.glyph !== "normal"));
    assert.deepEqual(
      await page.evaluate(() => ({
        mode: ui8InitialChart.theme.mode,
        animations: ui8InitialChart.chart.animations.enabled
      })),
      { mode: "dark", animations: false }
    );
    await page.evaluate(() => document.documentElement.setAttribute("data-bs-theme", "light"));
    await page.waitForFunction(() => window.ui8ThemeUpdates.includes("light"));
    await page.waitForFunction(() =>
      document.querySelector(".apexcharts-tooltip")?.classList.contains("apexcharts-theme-light")
    );
    console.log(
      "UI8 performance fixture",
      await page.evaluate(() => {
        const resources = performance.getEntriesByType("resource");
        const paint = performance.getEntriesByName("first-contentful-paint")[0];
        return {
          resources: resources.length,
          encodedBytes: resources.reduce((sum, item) => sum + item.encodedBodySize, 0),
          firstContentfulPaintMs: paint?.startTime || null
        };
      })
    );
    assert.equal(await page.evaluate(() => App.navigate("/admin?tab=users")), true);
    await page.waitForFunction(() => document.querySelector("[data-admin-root]")?.dataset.adminView === "users");
    const count = await page.evaluate(() => window.ui8ThemeUpdates.length);
    await page.evaluate(() => document.documentElement.setAttribute("data-bs-theme", "dark"));
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
    assert.equal(await page.evaluate(() => window.ui8ThemeUpdates.length), count);
    assert.equal(await page.evaluate(() => App.navigate("/admin?tab=site")), true);
    await page.waitForSelector('[data-site-settings-save="basic"]');
    const loaderIcons = await page.evaluate(() =>
      ["ki-loading", "ki-category"].map(name => {
        const icon = document.querySelector(".ki-solid." + name);
        return (
          !!icon &&
          icon.getAttribute("aria-hidden") === "true" &&
          !["none", "normal"].includes(getComputedStyle(icon, "::before").content)
        );
      })
    );
    assert.deepEqual(loaderIcons, [true, true]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    services.realtime.close();
    await require("../../services/realtimeCluster").stop();
    await require("../../services/cache").stop();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
