"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const cluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");
const limiter = require("../../middleware/rateLimit");

test(
  "UI0 Metronic first-party Admin runtime matrix: vi/en, light/dark, mobile/desktop, plugins and navigation",
  { timeout: 180000 },
  async () => {
    const uri = process.env.MONGO_URI || "";
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    assert.ok(process.env.JWT_SECRET, "Use an isolated test JWT secret");
    await mongoose.connect(uri, { dbName: "app_ci_ui0_metronic_matrix" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previousUrl = process.env.APP_URL;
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
        { key: "site_logo", value: "/media/logos/favicon.ico", type: "string" },
        { key: "site_language", value: "vi", type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const user = await User.create({
        name: "UI0 Browser Fixture",
        username: "ui0_browser_fixture",
        email: "ui0-browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const matrix = [
        { width: 320, lang: "vi", theme: "light", tab: "users" },
        { width: 390, lang: "en", theme: "dark", tab: "seo" },
        { width: 390, lang: "vi", theme: "light", tab: "users" },
        { width: 1280, lang: "en", theme: "light", tab: "site" },
        { width: 1280, lang: "vi", theme: "dark", tab: "users" }
      ];
      const evidence = [];
      for (const item of matrix) {
        limiter.reset();
        const ctx = await browser.createBrowserContext();
        const page = await ctx.newPage();
        await page.setViewport({ width: item.width, height: 850, hasTouch: item.width < 992 });
        await page.evaluateOnNewDocument(theme => {
          localStorage.setItem("data-bs-theme", theme);
        }, item.theme);
        const session = await services.auth.createSession(user, { get: () => "UI0 isolated browser", ip: "127.0.0.1" });
        await page.setCookie(
          { name: "auth_token", value: session.token, url: base, httpOnly: true },
          { name: "lang", value: item.lang, url: base }
        );
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(base + "/admin?tab=" + item.tab, { waitUntil: "domcontentloaded" });
        const selector =
          item.tab === "seo"
            ? '[data-seo-tab="overview"]'
            : item.tab === "site"
              ? "[data-admin-panel] input"
              : "[data-admin-users-body]";
        await page.waitForSelector(selector, { timeout: 20000 });
        await page.waitForFunction(() => window.App?.navigate && !document.querySelector(".page-loader.show"), {
          timeout: 20000
        });
        const info = await page.evaluate(() => {
          const loaded = performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname);
          const scriptUrls = [...document.querySelectorAll("script[src]")].map(x => new URL(x.src).pathname);
          const globals = {
            KTComponents: typeof window.KTComponents,
            KTMenu: typeof window.KTMenu,
            KTDrawer: typeof window.KTDrawer,
            Swal: typeof window.Swal,
            jQuery: typeof window.jQuery,
            DataTables: typeof window.jQuery?.fn?.DataTable,
            Select2: typeof window.jQuery?.fn?.select2,
            Autosize: typeof window.autosize,
            Flatpickr: typeof window.flatpickr,
            Dropzone: typeof window.Dropzone,
            ClipboardJS: typeof window.ClipboardJS,
            AppInfiniteTable: typeof window.App?.infiniteTable
          };
          const panes = document.querySelectorAll("[data-admin-panel]");
          const tabs = document.querySelectorAll("[data-admin-subtab]");
          return {
            lang: document.documentElement.lang,
            theme: document.documentElement.dataset.bsTheme,
            pathname: location.pathname,
            tab: new URL(location.href).searchParams.get("tab"),
            width: innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            tabs: tabs.length,
            panes: panes.length,
            resources: scriptUrls.concat(loaded).filter(p => p.includes("plugins") || p.includes("scripts.bundle")),
            globals
          };
        });
        assert.equal(info.lang, item.lang, JSON.stringify(info));
        assert.equal(info.theme, item.theme, JSON.stringify(info));
        assert.equal(info.tab, item.tab);
        assert.equal(info.pathname, "/admin");
        assert.ok(info.resources.includes("/plugins/global/plugins.bundle.js"), "Metronic global bundle loaded");
        assert.ok(info.scrollWidth <= info.width + 2, "No horizontal overflow: " + JSON.stringify(info));
        assert.ok(["object", "function"].includes(info.globals.KTComponents));
        assert.equal(info.globals.AppInfiniteTable, "function");
        assert.equal(info.panes, 1);
        const sandboxErrors = errors.filter(
          error => error.includes("document is sandboxed") && error.includes("localStorage")
        );
        const otherErrors = errors.filter(error => !sandboxErrors.includes(error));
        assert.deepEqual(otherErrors, [], "Unexpected main browser errors");
        evidence.push({ ...item, ...info, errors: [], sandboxIframeErrors: sandboxErrors.length });
        if (process.env.UI0_SCREENSHOT_DIR) {
          fs.mkdirSync(process.env.UI0_SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({
            path: path.join(
              process.env.UI0_SCREENSHOT_DIR,
              "ui0-" + item.width + "-" + item.lang + "-" + item.theme + "-" + item.tab + ".png"
            ),
            fullPage: true
          });
        }
        await ctx.close();
      }
      if (process.env.UI0_EVIDENCE_FILE) {
        fs.writeFileSync(
          process.env.UI0_EVIDENCE_FILE,
          JSON.stringify(
            {
              kind: "isolated_browser_fixture",
              comment:
                "Not a production acceptance test; JS globals record actual runtime availability without assuming every plugin must be globally initialized.",
              tested: evidence
            },
            null,
            2
          ) + "\n"
        );
      }
      console.log(
        "UI0 BROWSER EVIDENCE:",
        JSON.stringify(
          evidence.map(({ width, lang, theme, tab, globals, scrollWidth }) => ({
            width,
            lang,
            theme,
            tab,
            globals,
            scrollWidth
          }))
        )
      );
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
