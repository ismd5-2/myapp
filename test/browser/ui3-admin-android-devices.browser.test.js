"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const Config = require("../../models/Config");
const User = require("../../models/User");
const Device = require("../../models/AndroidDevice");
const Command = require("../../models/AndroidCommand");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Admin Android Devices and Command History: cursor page2, 390px and AJAX cleanup",
  { timeout: 140000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27018/app_ci");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_android24" });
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
        { key: "site_url", value: base, type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const owner = await User.create({
        name: "UI3 Device Admin",
        username: "ui3_device_admin",
        email: "ui3-device-admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const devices = await Device.insertMany(
        Array.from({ length: 43 }, (_, i) => ({
          name: "UI3 Agent " + String(i).padStart(2, "0"),
          tokenHash: "f".repeat(64),
          createdBy: owner._id
        }))
      );
      const newest = devices[42];
      await Command.insertMany(
        Array.from({ length: 25 }, (_, i) => ({
          device: newest._id,
          requestId: crypto.randomUUID(),
          actor: owner._id,
          session: "ui3-fixture-session",
          connectionId: "fixture",
          action: "inspect",
          digest: "a".repeat(64),
          state: "succeeded",
          expiresAt: new Date(Date.now() + 86400000),
          createdAt: new Date(Date.now() - i * 60000)
        }))
      );
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage(),
        errors = [],
        requests = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", req => {
        if (req.url().includes("/api/admin/android-devices")) requests.push(req.url());
      });
      await page.setViewport({ width: 390, height: 844 });
      const session = await services.auth.createSession(owner, {
        get: () => "UI3 Android24",
        ip: "127.0.0.1"
      });
      await page.setCookie({ name: "auth_token", value: session.token, url: base, httpOnly: true });
      await page.goto(base + "/admin?tab=android", { waitUntil: "domcontentloaded" });
      const deviceRows = "[data-ui3-android-devices] tr";
      const historyRows = "[data-ui3-android-history] tr";
      await page.waitForFunction(
        selector => document.querySelectorAll(selector).length === 20,
        { timeout: 26000 },
        deviceRows
      );
      assert.ok(requests.some(url => url.endsWith("/api/admin/android-devices")));
      await page.$eval(deviceRows + ":last-child", row => row.scrollIntoView({ block: "end" }));
      for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1200 });
      await page.waitForFunction(
        selector => document.querySelectorAll(selector).length > 20,
        { timeout: 16000 },
        deviceRows
      );
      assert.ok(requests.some(url => url.includes("/android-devices?cursor=")));
      await page.$eval(deviceRows + ":first-child button", button => button.click());
      await page.waitForFunction(
        selector => document.querySelectorAll(selector).length === 20,
        { timeout: 18000 },
        historyRows
      );
      assert.ok(requests.some(url => /\/android-devices\/[a-f0-9]{24}\/history$/.test(url)));
      await page.$eval(historyRows + ":last-child", row => row.scrollIntoView({ block: "end" }));
      for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1000 });
      await page.waitForFunction(
        selector => document.querySelectorAll(selector).length > 20,
        { timeout: 16000 },
        historyRows
      );
      assert.ok(requests.some(url => /\/android-devices\/[a-f0-9]{24}\/history\?cursor=/.test(url)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-ui3-android-devices]"), { timeout: 15000 });
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 0);
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
    }
  }
);
