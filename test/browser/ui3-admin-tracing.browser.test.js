"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const SystemLog = require("../../models/SystemLog");
const ApiEvent = require("../../models/ApiMonitorEvent");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Admin Tracing: 45 slow API alerts page by cursor, realtime reload and cleanup",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_tracing" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const originalUrl = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.init();
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false },
        { key: "site_url", value: base },
        { key: "site_language", value: "vi" },
        {
          key: "table_presentation",
          type: "object",
          value: { tables: { "admin.tracing-alerts": { mode: "scroll", batchSize: 10 } } }
        }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const admin = await User.create({
        name: "UI3 Tracing Admin",
        username: "ui3_tracing_admin",
        email: "ui3-tracing-admin@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const fixture = i => ({
        level: "warn",
        time: new Date(Date.now() - (50 - i) * 60000),
        message: "tracing.slow_api",
        method: "GET",
        path: "/api/ui3/slow/" + i,
        statusCode: 200,
        details: { durationMs: 300 + i, traceId: "a".repeat(32) }
      });
      await SystemLog.insertMany(Array.from({ length: 45 }, (_, i) => fixture(i)));
      const traceId = "a".repeat(32);
      await ApiEvent.insertMany([
        { traceId, requestId: "fixture-matching", route: "/api/ui3/matching", method: "GET", statusCode: 200 },
        {
          traceId: "b".repeat(32),
          requestId: "fixture-other",
          route: "/api/ui3/other",
          method: "GET",
          statusCode: 200
        },
        { requestId: "fixture-legacy", route: "/api/ui3/legacy", method: "GET", statusCode: 200 }
      ]);
      await SystemLog.create({
        level: "warn",
        message: "fixture_other_trace",
        details: { traceId: "b".repeat(32) }
      });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      let traceRequest;
      await page.setRequestInterception(true);
      page.on("request", request => {
        if (request.url().includes("/tracing/trace/")) traceRequest = request;
        else request.continue();
      });
      const requests = [],
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", request => {
        if (request.url().includes("/tracing/alerts?")) requests.push(request.url());
      });
      await page.setViewport({ width: 390, height: 770 });
      const session = await services.auth.createSession(admin, { get: () => "UI3 tracing fixture", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=core&coreTab=tracing", { waitUntil: "domcontentloaded" });
      const rows = "[data-ui3-tracing-alerts] tbody tr";
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 25000 }, rows);
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
      assert.ok(requests.some(url => /\/tracing\/alerts\?limit=10&q=$/.test(url)));
      await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
      for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1300 });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, { timeout: 15000 }, rows);
      assert.ok(requests.some(url => /\/tracing\/alerts\?limit=10&q=&cursor=/.test(url)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.waitForFunction(() => App.socket?.connected, { timeout: 15000 });
      await page.type('[data-trace-policy="thresholdMs"]', "");
      await page.$eval('[data-trace-policy="thresholdMs"]', input => {
        input.value = "2876";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.type("[data-trace-lookup]", "a".repeat(32));
      await page.$eval("[data-trace-lookup]", input => input.form.requestSubmit());
      await new Promise((resolve, reject) => {
        const until = Date.now() + 5000;
        const check = () =>
          traceRequest
            ? resolve()
            : Date.now() > until
              ? reject(new Error("trace request missing"))
              : setTimeout(check, 10);
        check();
      });
      await SystemLog.create({ ...fixture(46), time: new Date(), path: "/api/ui3/slow/new" });
      services.realtime.emitLocalPermission("system.read", "system:log", { message: "tracing.slow_api" });
      await page.waitForFunction(
        sel => {
          const list = [...document.querySelectorAll(sel)];
          return list.length === 10 && list[0]?.textContent.includes("/api/ui3/slow/new");
        },
        { timeout: 18000 },
        rows
      );
      assert.equal(
        await page.$eval('[data-trace-policy="thresholdMs"]', input => input.value),
        "2876",
        "realtime overview preserves unsaved policy"
      );
      await traceRequest.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            traceId: "a".repeat(32),
            durationMs: 123,
            spans: [
              { id: "b".repeat(16), name: "trace race result", service: "app", durationMs: 123, offsetMs: 0 },
              {
                id: "c".repeat(16),
                name: "database fixture span",
                service: "db",
                durationMs: 30,
                offsetMs: 10,
                error: true
              }
            ]
          }
        })
      });
      await page.waitForFunction(() =>
        document.querySelector("[data-admin-panel]").textContent.includes("trace race result")
      );
      await page.select("select:has(option[value=db])", "db");
      await page.waitForFunction(() => {
        const text = document.querySelector("[data-admin-panel]").textContent;
        return text.includes("database fixture span") && !text.includes("trace race result");
      });
      const apiLink = await page.$eval('a[href*="apiTab=history"][href*="traceId="]', el => el.getAttribute("href"));
      const logLink = await page.$eval('a[href*="tab=logs"][href*="traceId="]', el => el.getAttribute("href"));
      await page.evaluate(href => App.navigate(href), apiLink);
      await page.waitForSelector('[data-api-monitor-history] [data-api-monitor-event="fixture-matching"]');
      assert.equal(await page.$$eval("[data-api-monitor-history] [data-api-monitor-event]", rows => rows.length), 1);
      assert.ok(await page.$('[data-api-monitor-history] a[href*="coreTab=tracing"]'));
      await page.evaluate(href => App.navigate(href), logLink);
      await page.waitForSelector('[data-log-key] a[href*="coreTab=tracing"]');
      const evidence = await page.evaluate(async id => {
        const logs = (await App.request("/api/admin/system/logs?traceId=" + id.toUpperCase())).data;
        const exact = (await App.request("/api/admin/core/api-monitor/history?traceId=" + id)).data;
        return { matches: logs.length, allMatch: logs.every(entry => entry.traceId === id), api: exact.items.length };
      }, traceId);
      assert.deepEqual(evidence, { matches: 46, allMatch: true, api: 1 });
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-ui3-tracing-alerts]"), { timeout: 15000 });
      assert.equal(await page.evaluate(() => App.socket?.listeners("system:log").length || 0), 0);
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
      if (originalUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = originalUrl;
    }
  }
);
