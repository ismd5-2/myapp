"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const screenshotDir =
  process.env.CLEANUP_SCREENSHOT_DIR || require("node:path").join(require("node:os").tmpdir(), "cleanup-cron-browser");
require("node:fs").mkdirSync(screenshotDir, { recursive: true });
const puppeteer = require("puppeteer-core");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const SystemLog = require("../../models/SystemLog");
const CronJob = require("../../models/CronJob");
const createApp = require("../../app");
test(
  "cleanup navigation, preview, drafts and responsive vi/en matrix",
  { skip: !process.env.CLEANUP_MONGO_URI, timeout: 240000 },
  async () => {
    assert.match(process.env.CLEANUP_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37099\/app_ci$/);
    await mongoose.connect(process.env.CLEANUP_MONGO_URI, { dbName: "app_ci_cleanup_cron_browser" });
    const previousAppUrl = process.env.APP_URL;
    let server, browser;
    try {
      await mongoose.connection.dropDatabase();
      const user = await User.create({
        name: "cleanup-browser",
        username: "cleanup-browser",
        email: "cleanup-browser@example.invalid",
        role: "admin",
        passwordHash: "unused"
      });
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      await services.config.load();
      const old = new Date(Date.now() - 180 * 86400000);
      await SystemLog.create({ level: "warn", message: "cleanup old fixture", time: old });
      await CronJob.create([
        { name: "Cleanup system logs A", task: "system_log_cleanup", enabled: false },
        { name: "Cleanup system logs B", task: "system_log_cleanup", enabled: false }
      ]);
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      services.realtime.init(server);
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      const session = await services.auth.createSession(user, { get: () => "cleanup fixture", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext();
            const page = await context.newPage();
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 844 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            await page.goto(base + "/admin?tab=retention", { waitUntil: "networkidle0" });
            await page
              .waitForSelector('[data-admin-panel] input[type="number"]', { timeout: 15000 })
              .catch(async () => {
                await page.waitForFunction(() => document.querySelectorAll('input[type="number"]').length === 12);
              });
            assert.equal(await page.$$eval('input[type="number"]', els => els.length), 12);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
              true,
              "no horizontal page overflow"
            );
            assert.equal(
              await page.evaluate(
                () =>
                  document.body.textContent.includes("Cleanup system logs A") &&
                  document.body.textContent.includes("Cleanup system logs B")
              ),
              true
            );
            const missing = await page.evaluate(() => document.body.innerText.includes("cleanup_manager."));
            assert.equal(missing, false, "translated labels: " + (await page.evaluate(() => document.body.innerText)));
            await page.evaluate(() => {
              const el = document.querySelector('input[type="number"]');
              el.value = "37";
              el.dispatchEvent(new Event("input", { bubbles: true }));
              App.socket?.emit("fixture-local-unused");
              App.confirm = async () => false;
            });
            // Simulate a shared socket invalidation while preserving the local draft.
            await page.evaluate(() => {
              for (const fn of App.socket?.listeners("retention:changed") || []) fn({});
            });
            assert.equal(await page.$eval('input[type="number"]', el => el.value), "37");
            await page.evaluate(() => document.querySelector("[data-retention-refresh]").click());
            assert.equal(
              await page.$eval('input[type="number"]', el => el.value),
              "37",
              "cancel refresh preserves draft"
            );
            await page.evaluate(() => {
              App.confirm = async () => true;
              document.querySelector("[data-retention-refresh]").click();
            });
            await page.waitForFunction(() => document.querySelector('input[type="number"]')?.value === "30");
            if (width === 1280 && theme === "light") {
              await page.evaluate(() => {
                App.confirm = async () => false;
                document.querySelector("[data-retention-preview]").click();
              });
              await page.waitForNetworkIdle({ idleTime: 300 });
              assert.equal(
                await SystemLog.countDocuments({ message: "cleanup old fixture" }),
                1,
                "cancel preview never cleans"
              );
            }
            await page.screenshot({
              path: screenshotDir + "/cleanup-" + lang + "-" + theme + "-" + width + ".png",
              fullPage: true
            });
            await context.close();
          }
      const page = await browser.newPage();
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=core&coreTab=retention", { waitUntil: "networkidle0" });
      await page.waitForFunction(() => new URLSearchParams(location.search).get("tab") === "retention");
      await page.waitForSelector("[data-retention-preview]");
      await page.evaluate(() => {
        const input = document.querySelector('[data-retention-manager] input[type="number"]');
        input.value = "31";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.parentElement.querySelector("button").click();
      });
      await require("../helpers/core-client").until(
        async () => (await Config.findOne({ key: "retention_trash_days" }))?.value === 31
      );
      await page.waitForFunction(
        () => document.querySelector('[data-retention-manager] input[type="number"]')?.value === "31"
      );
      await page.evaluate(() => {
        App.confirm = async () => true;
        document.querySelector('[data-retention-preview="systemLogs"]').click();
      });
      await require("../helpers/core-client").until(
        async () => (await SystemLog.countDocuments({ message: "cleanup old fixture" })) === 0
      );

      await page.goto(base + "/admin?tab=site", { waitUntil: "networkidle0" });
      await page.waitForSelector('[data-site-settings-tab="basic"]');
      assert.equal(await page.$('[data-site-settings-tab="automation"]'), null);
      await page.close();
      assert.deepEqual(errors, []);
    } catch (error) {
      if (browser)
        for (const page of await browser.pages())
          console.error(
            "BROWSER_DIAGNOSTIC",
            await page
              .evaluate(() => ({ url: location.href, body: document.body.innerText.slice(0, 3000) }))
              .catch(() => ({}))
          );
      throw error;
    } finally {
      if (previousAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousAppUrl;
      await browser?.close();
      await services.systemTasks.stop();
      services.realtime.close();
      await services.realtimeCluster.stop();
      await services.cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
