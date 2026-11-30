"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Endpoint = require("../../models/WebhookEndpoint");
const Delivery = require("../../models/WebhookDelivery");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Webhooks: endpoint and delivery lists each own cursor paging, filters and cleanup",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_webhooks_paging" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previous = process.env.APP_URL;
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
      await require("../../models/Config").create({
        key: "table_presentation",
        type: "object",
        value: {
          tables: {
            "admin.webhook-endpoints": { mode: "scroll", batchSize: 10 },
            "admin.webhook-deliveries": { mode: "scroll", batchSize: 10 }
          }
        }
      });
      await services.webhooks.init();
      services.realtime.init(server);
      const admin = await User.create({
        name: "UI3 Webhooks Admin",
        username: "ui3_webhooks_admin",
        email: "ui3-webhooks-admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const endpoints = await Endpoint.insertMany(
        Array.from({ length: 28 }, (_, i) => ({
          name: "UI3 Endpoint " + String(i + 1).padStart(2, "0"),
          url: "https://receiver.example.invalid/hooks/" + (i + 1),
          events: ["user.created"],
          secretEncrypted: "fixture-encrypted-" + (i + 1),
          createdBy: admin._id,
          enabled: true
        }))
      );
      await Delivery.insertMany(
        Array.from({ length: 33 }, (_, i) => ({
          endpoint: endpoints[i % endpoints.length]._id,
          endpointName: endpoints[i % endpoints.length].name,
          dedupeKey: "ui3-webhook-delivery-" + i,
          eventId: "ui3-event-" + i,
          event: "user.created",
          url: "https://receiver.example.invalid/hooks/" + (i + 1),
          body: JSON.stringify({ id: "ui3-event-" + i }),
          status: i % 2 === 0 ? "failed" : "delivered",
          attempts: 1,
          maxAttempts: 3,
          durationMs: 31,
          statusCode: i % 2 === 0 ? 500 : 200
        }))
      );
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [],
        requests = [];
      page.on("pageerror", e => errors.push(e.message));
      page.on("request", req => {
        if (req.url().includes("/api/admin/core/webhooks/")) requests.push(req.url());
      });
      await page.setViewport({ width: 390, height: 790 });
      const session = await services.auth.createSession(admin, { get: () => "UI3 test", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=core&coreTab=webhooks", { waitUntil: "domcontentloaded" });
      const tables = "[data-admin-panel] .table-responsive tbody";
      await page.waitForFunction(
        sel =>
          document.querySelectorAll(sel).length === 2 &&
          [...document.querySelectorAll(sel)].every(table => table.rows.length >= 10),
        { timeout: 26000 },
        tables
      );
      const tablesCount = await page.evaluate(
        sel => [...document.querySelectorAll(sel)].map(table => table.rows.length),
        tables
      );
      assert.deepEqual(tablesCount, [10, 10]);
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 2);
      await page.evaluate(
        sel => [...document.querySelectorAll(sel)][0].lastElementChild.scrollIntoView({ block: "end" }),
        tables
      );
      for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1450 });
      await page.waitForFunction(sel => document.querySelector(sel)?.rows.length > 10, { timeout: 16000 }, tables);
      assert.ok(requests.some(url => /\/webhooks\/\?limit=10&q=&cursor=[a-f0-9]{24}/.test(url)));
      await page.evaluate(
        sel => [...document.querySelectorAll(sel)][1].lastElementChild.scrollIntoView({ block: "end" }),
        tables
      );
      for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1450 });
      await page.waitForFunction(
        sel => [...document.querySelectorAll(sel)][1]?.rows.length > 10,
        { timeout: 16000 },
        tables
      );
      assert.ok(requests.some(url => /\/deliveries\?limit=10.*[&]paged=1.*[&]cursor=/.test(url)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      const statusSelectors = await page.evaluate(() =>
        [...document.querySelectorAll("[data-admin-panel] select")].map(x => [
          x.getAttribute("aria-label"),
          x.options.length
        ])
      );
      const statusIndex = statusSelectors.findIndex(item => item[1] === 7 && item[0] === null);
      assert.ok(statusIndex >= 0);
      const filteredResponse = page.waitForResponse(
        response => response.url().includes("/deliveries?") && response.url().includes("status=failed"),
        { timeout: 15000 }
      );
      await page.evaluate(i => {
        const el = [...document.querySelectorAll("[data-admin-panel] select")][i];
        el.value = "failed";
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, statusIndex);
      await page.waitForFunction(
        sel => [...document.querySelectorAll(sel)][1]?.rows.length === 10,
        { timeout: 15000 },
        tables
      );
      await filteredResponse;
      assert.ok(requests.some(url => url.includes("status=failed")));
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("#webhook-name"), { timeout: 15000 });
      assert.equal(await page.evaluate(() => App.socket?.listeners("core:webhooks").length || 0), 0);
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser?.close();
      services.webhooks.stop();
      services.jobQueue.stop();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      if (previous === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previous;
      delete globalThis.configs;
    }
  }
);
