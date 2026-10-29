"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Addon = require("../../models/Addon");
const services = require("../../services");
const realtimeCluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test("UI3 installed Addons remote cursor loads 27 cards safely with cleanup", { timeout: 120000 }, async () => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_addon_runtime" });
  await mongoose.connection.dropDatabase();
  const server = createApp().listen(0, "127.0.0.1");
  const previous = process.env.APP_URL;
  let browser;
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://localhost:" + server.address().port;
    process.env.APP_URL = base;
    await Config.init();
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "single_login_session", value: false, type: "boolean" },
      { key: "site_url", value: base, type: "string" },
      { key: "site_language", value: "vi", type: "string" }
    ]);
    await services.config.load();
    services.realtime.init(server);
    const admin = await User.create({
      name: "UI3 Addon Administrator",
      username: "ui3_addon_admin",
      email: "ui3-addon-admin@example.invalid",
      passwordHash: "unused",
      role: "admin"
    });
    await Addon.insertMany(
      Array.from({ length: 27 }, (_, i) => {
        const id = "ui3-runtime-" + String(i + 1).padStart(2, "0");
        return {
          _id: id,
          manifest: {
            apiVersion: 1,
            id,
            name: "UI3 Runtime Addon " + String(i + 1).padStart(2, "0"),
            version: "1.0.0",
            core: ">=1.0.0 <2.0.0",
            description: "Isolated pagination fixture",
            entry: "server.js",
            ui: "ui.js",
            access: "user",
            permissions: [],
            dataVersion: 1,
            dataCompatibility: [1],
            settings: []
          },
          digest: "a".repeat(64),
          enabled: false,
          trust: { source: "official", trusted: true }
        };
      })
    );
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    const errors = [],
      urls = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", req => {
      if (req.url().includes("/api/admin/addons?")) urls.push(req.url());
    });
    await page.setViewport({ width: 390, height: 780 });
    const session = await services.auth.createSession(admin, { get: () => "UI3 fixture", ip: "127.0.0.1" });
    await page.setCookie(...(await sessionCookies(base, session.token)));
    await page.goto(base + "/admin?tab=addons", { waitUntil: "domcontentloaded" });
    const rows = "[data-ui3-addon-list] > article.card";
    await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 25000 }, rows);
    assert.equal(await page.$eval("[data-ui3-addon-list]", el => el.dataset.ui3AddonList), "1");
    assert.ok(urls.some(url => /\/api\/admin\/addons\?.*limit=10/.test(url)));
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
    await page.$eval(rows + ":last-of-type", el => el.scrollIntoView({ block: "end" }));
    for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1600 });
    await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, { timeout: 16000 }, rows);
    assert.ok(urls.some(url => /\/api\/admin\/addons\?.*cursor=/.test(url)));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.equal(
      await page.evaluate(sel => {
        const names = [...document.querySelectorAll(sel)].map(
          card => card.textContent.match(/UI3 Runtime Addon \d+/)?.[0]
        );
        return new Set(names).size === names.length;
      }, rows),
      true
    );
    await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
    await page.waitForSelector("[data-admin-users-body]", { timeout: 14000 });
    assert.equal(await page.evaluate(() => document.querySelector("[data-ui3-addon-list]")), null);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser?.close();
    services.realtime.close();
    await realtimeCluster.stop();
    await cache.stop();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previous;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
});
