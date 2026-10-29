"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const UserActivity = require("../../models/UserActivity");
const userActivity = require("../../services/userActivity");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test("UI3 account activity 25-row cursor, 80% scroll, socket prepend and cleanup", { timeout: 120000 }, async () => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_activity" });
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
      name: "UI3 Activity Admin",
      username: "ui3_activity_admin",
      email: "ui3-activity-admin@example.invalid",
      passwordHash: "unused",
      role: "admin"
    });
    await UserActivity.insertMany(
      Array.from({ length: 53 }, (_, i) => ({
        user: admin._id,
        type: "password_changed",
        ip: "127.0.0.1",
        source: "self",
        metadata: {},
        createdAt: new Date(Date.now() - (53 - i) * 1000)
      }))
    );
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    const urls = [],
      errors = [];
    page.on("request", req => {
      if (req.url().includes("/api/auth/activity")) urls.push(req.url());
    });
    page.on("pageerror", err => errors.push(err.message));
    await page.setViewport({ width: 390, height: 770 });
    const session = await services.auth.createSession(admin, { get: () => "UI3 fixture", ip: "127.0.0.1" });
    await page.setCookie(...(await sessionCookies(base, session.token)));
    await page.goto(base + "/profile?tab=activity", { waitUntil: "domcontentloaded" });
    const rows = "[data-account-activity] [data-activity-id]";
    await page.waitForFunction(sel => document.querySelectorAll(sel).length === 25, { timeout: 23000 }, rows);
    assert.ok(urls.some(url => url.includes("/api/auth/activity?limit=25")));
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
    assert.equal(await page.evaluate(() => document.querySelector("[data-activity-more]")), null);
    await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
    for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1200 });
    await page.waitForFunction(sel => document.querySelectorAll(sel).length > 25, { timeout: 16000 }, rows);
    assert.ok(urls.some(url => url.includes("&before=")));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);

    await page.waitForFunction(() => App.socket?.connected, { timeout: 12000 });
    const added = await userActivity.record(admin._id, "two_factor_enabled", { ip: "127.0.0.1" });
    await page.waitForFunction(
      id => document.querySelector("[data-account-activity] [data-activity-id]")?.dataset.activityId === id,
      { timeout: 12000 },
      added.id
    );
    await page.evaluate(() => document.querySelector('[data-account-tab="profile"]').click());
    await page.waitForFunction(() => !document.querySelector("[data-account-activity]"), { timeout: 12000 });
    assert.equal(await page.evaluate(() => App.socket.listeners("account:activity").length), 0);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser?.close();
    services.realtime.close();
    await cluster.stop();
    await cache.stop();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previous;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
});
