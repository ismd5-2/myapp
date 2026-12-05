"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const Config = require("../../models/Config");
const User = require("../../models/User");
const AuthSession = require("../../models/AuthSession");
const Script = require("../../models/AndroidAutomationScript");
const Device = require("../../models/AndroidDevice");
const Trigger = require("../../models/AndroidAutomationTrigger");
const Package = require("../../models/AndroidAutomationPackage");
const Run = require("../../models/AndroidAutomationRun");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Admin Automation: Script/History/Trigger/Package cursors, 390px and teardown",
  { timeout: 150000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_automation23" });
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
        { key: "site_language", value: "vi", type: "string" },
        { key: "table_presentation", type: "object", value: { global: { mode: "scroll", batchSize: 10 } } }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const owner = await User.create({
        name: "UI3 Automation23",
        username: "ui3_automation23",
        email: "ui3-automation23@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(owner, { get: () => "UI3 automation23", ip: "127.0.0.1" });
      const sessionRow = await AuthSession.findOne({ user: owner._id }).lean();
      const device = await Device.create({ name: "UI3 fixture", tokenHash: "f".repeat(64), createdBy: owner._id });
      const scripts = Array.from({ length: 28 }, (_, i) => {
        const id = "ui3_aut23_" + String(i).padStart(3, "0");
        const workflow = {
          formatVersion: 1,
          id,
          title: "UI3 Script " + i,
          scopes: ["ui.read"],
          steps: [{ type: "sleep", ms: 1 }]
        };
        return {
          _id: id,
          title: workflow.title,
          revision: 1,
          enabled: false,
          scopes: ["ui.read"],
          createdBy: owner._id,
          updatedBy: owner._id,
          versions: [{ number: 1, digest: "a".repeat(64), workflow, author: owner._id, createdAt: new Date() }]
        };
      });
      await Script.insertMany(scripts);
      await Trigger.insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          scriptId: scripts[i]._id,
          scriptRevision: 1,
          deviceId: device._id,
          type: "interval",
          intervalMs: 3600000,
          enabled: false,
          revision: 1,
          session: sessionRow._id,
          createdBy: owner._id,
          updatedBy: owner._id
        }))
      );
      await Package.insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          title: "UI3 package " + i,
          revision: 1,
          accessRevision: 1,
          createdBy: owner._id,
          versions: [{ number: 1, artifact: { manifest: { id: scripts[i]._id } }, createdAt: new Date() }]
        }))
      );
      await Run.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          _id: crypto.randomUUID(),
          scriptId: scripts[i]._id,
          revision: 1,
          device: device._id,
          actor: owner._id,
          session: String(sessionRow._id),
          state: "succeeded",
          stepCount: 1,
          createdAt: new Date(Date.now() - i * 60000),
          expiresAt: new Date(Date.now() + 86400000)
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
      page.on("pageerror", err => errors.push(err.message));
      page.on("request", req => {
        if (req.url().includes("/api/admin/android-automation")) requests.push(req.url());
      });
      await page.setViewport({ width: 390, height: 844 });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=automation", { waitUntil: "domcontentloaded" });
      const rows = [
        ["[data-automation-list] tr", "/android-automation/?limit=10"],
        ["[data-automation-history] tr", "/android-automation/runs?limit=10"],
        ["[data-trigger-rows] tr", "/android-automation/triggers"],
        ["[data-package-rows] tr", "/android-automation/packages/library"]
      ];
      await page.waitForFunction(
        entries => entries.every(([selector]) => document.querySelectorAll(selector).length === 10),
        { timeout: 30000 },
        rows
      );
      assert.equal(
        await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length >= 4),
        true
      );
      for (const [selector, path] of rows) {
        assert.ok(
          requests.some(uri => uri.includes(path)),
          "first request " + path
        );
        await page.$eval(selector, element => {
          const viewport = element.closest(".table-responsive");
          viewport.scrollTop = viewport.scrollHeight;
        });
        await page.waitForFunction(s => document.querySelectorAll(s).length > 10, { timeout: 18000 }, selector);
        assert.ok(
          requests.some(uri => uri.includes(path) && uri.includes("cursor=")),
          "cursor " + path
        );
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-automation-manager]"), { timeout: 15000 });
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
