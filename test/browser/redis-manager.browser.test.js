"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { createClient } = require("redis");
const { randomBytes } = require("node:crypto");
const puppeteer = require("puppeteer-core");
const { sessionCookies, until } = require("../helpers/core-client");
const createApp = require("../../app");
const services = require("../../services");
const uri = process.env.REDIS_MANAGER_BROWSER_MONGO_URI;
test(
  "Redis Manager authenticated desktop and mobile, preview, save, tabs and redaction",
  { skip: !uri, timeout: 180000 },
  async () => {
    assert.equal(uri, "mongodb://127.0.0.1:27017/app_ci_redis_manager_browser");
    assert.match(process.env.REDIS_URL, /^redis:\/\/127\.0\.0\.1:6379(?:\/\d+)?$/);
    const id = "qrm" + randomBytes(5).toString("hex");
    const key = id + ":webhook:retry",
      hidden = id + ":session:private";
    const redis = createClient({ url: process.env.REDIS_URL });
    redis.on("error", () => {});
    let browser, server, page;
    const errors = [];
    try {
      await mongoose.connect(uri, { autoCreate: false, autoIndex: false });
      await mongoose.connection.dropDatabase();
      const history = require("../../services/adminOperationHistory");
      for (let i = 2; i >= 0; i--)
        await history.write(
          8,
          { redisMemoryBytes: 1048576 * (5 - i) },
          { identity: "local", at: Date.now() - i * 300000 }
        );
      await redis.connect();
      await redis.hSet(key, { max_retries: "3", delay_ms: "2500" });
      await redis.set(hidden, "must-not-show");
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      const admin = await require("../../models/User").create({
        role: "admin",
        email: id + "@example.invalid",
        name: "Redis Browser",
        username: id,
        passwordHash: "unused"
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await services.config.set("site_url", base, "string", "", true);
      services.realtime.init(server);
      const token = (await services.auth.createSession(admin, { get: () => "test", ip: "127.0.0.1" })).token;
      const cookies = await sessionCookies(base, token);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
      });
      for (const [width, lang, theme] of [
        [1280, "vi", "light"],
        [390, "en", "dark"],
        [320, "vi", "dark"]
      ]) {
        const context = await browser.createBrowserContext();
        page = await context.newPage();
        page.setDefaultTimeout(15000);
        page.on("pageerror", e => errors.push(e.message));
        await page.setViewport({ width, height: 900 });
        await context.setCookie(...cookies, { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=core&coreTab=redisManager&lang=" + lang, { waitUntil: "domcontentloaded" });
        const root = "[data-redis-manager]";
        const action = name => root + ' [data-redis-action="' + name + '"]';
        await page.waitForSelector(action("search"));
        await page.evaluate(mode => document.documentElement.setAttribute("data-bs-theme", mode), theme);
        await page.type(root + " form input[type=search]", id + ":");
        await page.waitForFunction(s => !document.querySelector(s)?.disabled, {}, action("search"));
        await page.$eval(action("search"), b => b.click());
        await page.waitForFunction(
          (selector, key) => [...document.querySelectorAll(selector)].some(b => b.textContent === key),
          {},
          action("open"),
          key
        );
        await page.evaluate(
          (selector, key) => [...document.querySelectorAll(selector)].find(b => b.textContent === key).click(),
          action("open"),
          key
        );
        await page.waitForSelector(action("preview"));
        const text = await page.$eval(root, el => el.innerText);
        assert.doesNotMatch(text, /session:private|must-not-show|redis_manager\./);
        const next = String(width);
        await page.$$eval(
          root + " textarea",
          (areas, next) => {
            const index = areas.findIndex(a => a.value === "max_retries");
            if (index < 0) throw new Error("field not found");
            areas[index + 1].value = next;
          },
          next
        );
        if (process.env.REDIS_MANAGER_SCREENSHOTS)
          await page.screenshot({ path: process.env.REDIS_MANAGER_SCREENSHOTS + "/" + width + ".png", fullPage: true });
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
          "viewport " + width
        );
        await page.$eval(action("preview"), b => b.click());
        await page.waitForSelector(action("apply"));
        assert.ok((await page.$eval("[data-redis-preview]", el => el.textContent)).includes(next));
        assert.notEqual(await redis.hGet(key, "max_retries"), next);
        await page.$eval(action("apply"), b => b.click());
        await until(async () => (await redis.hGet(key, "max_retries")) === next);
        await page.waitForSelector(action("apply"), { hidden: true });
        await page.waitForSelector(action("search"));
        for (const [tab, selector] of [
          ["monitor", ".apexcharts-canvas"],
          ["integrations", "input"],
          ["journal", "table"],
          ["console", "input"],
          ["cleanup", "button[data-redis-action=schedule]"]
        ]) {
          await page.$eval(root + ' [data-id="' + tab + '"]', b => b.click());
          await page.waitForSelector(root + " section " + selector);
        }
        assert.deepEqual(errors, []);
        await context.close();
      }
    } catch (error) {
      if (page && !page.isClosed()) {
        console.log(errors, await page.evaluate(() => document.body.innerText.slice(-900)));
        if (process.env.REDIS_MANAGER_SCREENSHOTS)
          await page.screenshot({ path: process.env.REDIS_MANAGER_SCREENSHOTS + "/failure.png", fullPage: true });
      }
      throw error;
    } finally {
      await browser?.close();
      if (redis.isReady) await redis.del([key, hidden]);
      if (redis.isOpen) redis.destroy();
      require("../../services/redisInspector").stop();
      services.realtime.close();
      services.databaseHealth.stop();
      await services.cache.stop();
      await services.realtimeCluster.stop();
      if (server) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.name === "app_ci_redis_manager_browser") await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
