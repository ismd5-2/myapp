"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const Config = require("../../models/Config");
const User = require("../../models/User");
const Device = require("../../models/AndroidDevice");
const Script = require("../../models/AndroidAutomationScript");
const Batch = require("../../models/AndroidAutomationBatch");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Admin Android Automation Batches: 3 independent cursors, selection, details and cleanup",
  { timeout: 150000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_android_batches22" });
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
        {
          key: "table_presentation",
          type: "object",
          value: {
            tables: {
              "admin.android-automation-batch-devices": { mode: "scroll", batchSize: 25 },
              "admin.android-automation-batches": { mode: "scroll", batchSize: 10 },
              "admin.android-automation-batch-details": { mode: "scroll", batchSize: 10 }
            }
          }
        }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const owner = await User.create({
        name: "UI3 Admin Batch",
        username: "ui3_admin_batch",
        email: "ui3-batch@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(owner, { get: () => "UI3 Batch fixture", ip: "127.0.0.1" });
      await Script.create({
        _id: "ui3_batch_fixture",
        title: "UI3 Batch fixture",
        enabled: true,
        revision: 1,
        scopes: ["ui.read"],
        createdBy: owner._id,
        updatedBy: owner._id,
        versions: [
          {
            number: 1,
            digest: "a".repeat(64),
            workflow: {
              formatVersion: 1,
              id: "ui3_batch_fixture",
              title: "UI3 fixture",
              scopes: ["ui.read"],
              steps: [{ type: "sleep", ms: 1 }]
            },
            author: owner._id,
            createdAt: new Date()
          }
        ]
      });
      const devices = await Device.insertMany(
        Array.from({ length: 43 }, (_, i) => ({
          name: "UI3 Android " + String(i).padStart(2, "0"),
          tokenHash: "f".repeat(64),
          createdBy: owner._id
        }))
      );
      const chosen = devices.slice(0, 25);
      await Batch.insertMany(
        Array.from({ length: 24 }, (_, i) => ({
          _id: "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"),
          scriptId: "ui3_batch_fixture",
          scriptRevision: 1,
          maxParallel: 1,
          continuous: true,
          offlinePolicy: "wait",
          startWhen: "next_online",
          digest: "a".repeat(64),
          session: String(session.sessionId || owner._id),
          createdBy: owner._id,
          revision: 1,
          jobs: chosen.map(device => ({ deviceId: device._id, state: "succeeded", completed: 2, lastType: "sleep" }))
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
      page.on("request", request => {
        if (
          request.url().includes("/api/admin/android-automation/batches") ||
          request.url().includes("/api/admin/android-devices")
        )
          requests.push(request.url());
      });
      await page.setViewport({ width: 390, height: 844 });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=automation", { waitUntil: "domcontentloaded" });
      const devicesRows = "[data-batch-devices] tr";
      const batchRows = "[data-batch-rows] tr";
      const detailsRows = "[data-batch-details] tr";
      const scrollTable = selector =>
        page.$eval(selector, row => {
          const viewport = row.closest(".table-responsive");
          viewport.scrollTop = viewport.scrollHeight;
        });
      await page.waitForFunction(
        (a, b) => document.querySelectorAll(a).length === 25 && document.querySelectorAll(b).length === 10,
        { timeout: 30000 },
        devicesRows,
        batchRows
      );
      assert.equal(
        await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length >= 2),
        true
      );
      assert.ok(requests.some(url => url.includes("/android-devices")));
      assert.ok(requests.some(url => url.includes("/batches")));
      // Retain selected devices through a fresh remote page.
      await page.click(devicesRows + " input");
      await scrollTable(devicesRows);
      await page.waitForFunction(sel => document.querySelectorAll(sel).length > 25, { timeout: 18000 }, devicesRows);
      assert.ok(requests.some(url => /\/android-devices\?.*&cursor=/.test(url)));
      assert.equal(await page.$eval(devicesRows + " input", input => input.checked), true);
      await scrollTable(batchRows);
      await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, { timeout: 18000 }, batchRows);
      assert.ok(requests.some(url => /\/batches\?.*&cursor=/.test(url)));
      // Open Metronic action menu for a batch to load its 25 child device jobs.
      await page.$eval("[data-batch-rows] tr:first-child button", button => button.click());
      const batchDetail = "[data-batch-rows] tr:first-child .dropdown-menu .dropdown-item:first-child";
      await page.waitForSelector(batchDetail, { timeout: 10000 });
      await page.$eval(batchDetail, entry => entry.click());
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 17000 }, detailsRows);
      await scrollTable(detailsRows);
      await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, { timeout: 17000 }, detailsRows);
      assert.ok(requests.some(url => /\/batches\/[a-f0-9-]+\?.*&cursor=/.test(url)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-automation-batches]"), { timeout: 15000 });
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
