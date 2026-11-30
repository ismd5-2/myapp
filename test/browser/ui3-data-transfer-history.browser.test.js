"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Plan = require("../../models/DataTransferPlan");
const Config = require("../../models/Config");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Data Transfer history loads 27 plans over server pages and cleans up on AJAX navigation",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_transfer_history" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previousUrl = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      await Config.create({
        key: "table_presentation",
        value: { tables: { "admin.data-transfer-history": { pageSize: 10 } } },
        type: "object"
      });
      services.realtime.init(server);
      const owner = await User.create({
        name: "UI3 Transfer Owner",
        username: "ui3_transfer_owner",
        email: "transfer-owner@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      await Plan.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          actor: owner._id,
          state: "preview",
          summary: { total: i + 1, applied: 0 },
          taskId: "ui3-task-" + i,
          expiresAt: new Date(Date.now() + 2 * 3600 * 1000)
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
      page.on("pageerror", e => errors.push(e.message));
      page.on("request", req => {
        if (req.url().includes("/data-transfer/history?")) requests.push(req.url());
      });
      await page.setViewport({ width: 390, height: 790 });
      const session = await services.auth.createSession(owner, { get: () => "UI3 history", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=core&coreTab=transfer", { waitUntil: "domcontentloaded" });
      const rows = "[data-data-transfer] .table-responsive tbody tr";
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 28000 }, rows);
      const footer = '[data-table-id="admin.data-transfer-history"]';
      assert.ok(
        requests.some(url => {
          const params = new URL(url).searchParams;
          return params.get("page") === "1" && params.get("limit") === "10";
        })
      );
      const beforeJump = requests.length;
      await page.$eval(footer + ' input[type="number"]', input => {
        input.value = "3";
        input.form.requestSubmit();
      });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 7, { timeout: 20000 }, rows);
      assert.deepEqual(
        requests.slice(beforeJump).map(url => new URL(url).searchParams.get("page")),
        ["3"]
      );
      await page.$eval(footer + ' [data-table-page="first"]', button => button.click());
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 20000 }, rows);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.waitForFunction(() => App.socket?.connected, { timeout: 14000 });
      await Plan.create({
        actor: owner._id,
        state: "success",
        summary: { total: 999, applied: 999 },
        taskId: "ui3-task-new",
        expiresAt: new Date(Date.now() + 3600 * 1000)
      });
      services.realtime.emitLocalUser(String(owner._id), "account:data-transfer", {});
      await page.waitForFunction(
        sel =>
          document.querySelectorAll(sel).length === 10 &&
          [...document.querySelectorAll(sel)][0]?.textContent.includes("999"),
        { timeout: 17000 },
        rows
      );
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-data-transfer]"), { timeout: 15000 });
      assert.equal(await page.evaluate(() => App.socket?.listeners("account:data-transfer").length || 0), 0);
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      delete globalThis.configs;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
