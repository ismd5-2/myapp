"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const AuditLog = require("../../models/AuditLog");
const EmailOutbox = require("../../models/EmailOutbox");
const EmailLog = require("../../models/EmailLog");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Outbox and Audit remote cursor 80%, filter, socket lifecycle at mobile viewport",
  { timeout: 120000 },
  async () => {
    const mongoUri = process.env.UI3_OUTBOX_MONGO_URI || process.env.MONGO_URI || "";
    assert.match(mongoUri, /^mongodb:\/\/127\.0\.0\.1:(?:27017|37079)\/app_ci$/);
    await mongoose.connect(mongoUri, { dbName: "app_ci_ui3_outbox_audit" });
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
        { key: "site_language", value: "vi", type: "string" },
        { key: "table_presentation", value: { tables: { "admin.audit": { pageSize: 10 } } }, type: "object" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const admin = await User.create({
        name: "UI3 Outbox Audit Admin",
        username: "ui3_outbox_audit_admin",
        email: "ui3-outbox-audit-admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const expire = new Date(Date.now() + 5 * 86400000);
      await EmailOutbox.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          to: "ui3-" + i + "@example.invalid",
          subject: "UI3 Outbox fixture " + i,
          payload: "opaque-fixture",
          status: "pending",
          nextAttemptAt: expire,
          expiresAt: expire,
          purgeAt: expire
        }))
      );
      await EmailLog.create({
        status: "sent",
        transportOutcome: "accepted",
        to: ["ui3-sent@example.invalid"],
        subject: "UI3 sent email fixture",
        text: "Sent message body",
        html: "<p>Isolated preview</p>",
        response: "250 fixture accepted"
      });
      await AuditLog.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          actor: admin._id,
          action: "ui3.test_" + i,
          resource: i < 13 ? "config" : "account",
          target: "fixture-" + i,
          requestId: "ui3-browser-" + i
        }))
      );
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const requests = [],
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", req => {
        if (/\/api\/admin\/(outbox|audit)\?/.test(req.url())) requests.push(req.url());
      });
      await page.setViewport({ width: 390, height: 740 });
      const session = await services.auth.createSession(admin, {
        get: () => "UI3 browser fixture",
        ip: "127.0.0.1"
      });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=outbox", {
        waitUntil: "domcontentloaded"
      });
      const outboxRows = "[data-ui3-outbox] > .border-bottom";
      await page.waitForFunction(sel => document.querySelectorAll(sel).length >= 10, { timeout: 20000 }, outboxRows);
      assert.equal(await page.evaluate(sel => document.querySelectorAll(sel).length, outboxRows), 10);
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
      await page.$eval(outboxRows + ":last-of-type", row => row.scrollIntoView({ block: "end" }));
      for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1100 });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, { timeout: 16000 }, outboxRows);
      assert.ok(requests.some(url => /\/api\/admin\/outbox\?.*cursor=/.test(url)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);

      await page.locator("[data-outbox-search]").fill("ui3-1@example.invalid");
      await page.waitForFunction(
        sel => {
          const rows = document.querySelectorAll(sel);
          return rows.length === 1 && rows[0].textContent.includes("ui3-1@example.invalid");
        },
        {},
        outboxRows
      );
      assert.ok(requests.some(url => new URL(url).searchParams.get("q") === "ui3-1@example.invalid"));

      await page.$eval('[data-admin-subtab="emails"]', link => link.click());
      await page.waitForSelector("[data-email-rows] tr button");
      await page.locator("[data-email-rows] tr button").click();
      await page.waitForFunction(() =>
        document.querySelector("[data-sent-email-detail].show")?.textContent.includes("Sent message body")
      );
      assert.equal(await page.$eval("[data-sent-email-detail] iframe", frame => frame.getAttribute("sandbox")), "");
      await page.keyboard.press("Escape");
      await page.waitForSelector("[data-sent-email-detail]", { hidden: true });
      assert.ok(await page.evaluate(() => document.activeElement.closest("[data-email-rows]")));
      await page.$eval('[data-admin-subtab="outbox"]', link => link.click());
      await page.waitForSelector("[data-ui3-outbox]");
      // Outbox already owns the System sidebar. Opening its parent starts an
      // unrelated AJAX navigation that can replace the Audit link after lookup.
      await page.waitForFunction(() => document.querySelector("[data-admin-root]")?.dataset.adminView === "outbox");
      await page.waitForSelector('[data-admin-subtab="audit"]', {
        timeout: 12000
      });
      await page.$eval('[data-admin-subtab="audit"]', link => link.click());
      await page.waitForSelector("table[data-ui3-audit] tbody tr[data-audit-id]", { timeout: 16000 });
      await page.waitForFunction(() => document.querySelectorAll("table[data-ui3-audit] tbody tr").length === 10);
      assert.equal(await page.evaluate(() => App.socket.listeners("email:outbox").length), 0);
      const auditFooter = '[data-table-id="admin.audit"]';
      await page.$eval(auditFooter + ' [data-table-page="next"]', button => button.click());
      await page.waitForFunction(
        selector => document.querySelector(selector + ' [aria-current="page"]')?.textContent === "2",
        { timeout: 16000 },
        auditFooter
      );
      assert.equal(await page.$$eval("table[data-ui3-audit] tbody tr[data-audit-id]", rows => rows.length), 10);
      assert.ok(requests.some(url => /\/api\/admin\/audit\?.*page=2/.test(url)));
      await page.$eval("#audit-filter-resource", input => {
        input.value = "config";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.$eval("[data-admin-panel] form", form => form.requestSubmit());
      await page.waitForFunction(
        () => {
          const rows = [...document.querySelectorAll("table[data-ui3-audit] tbody tr")];
          return rows.length === 10 && rows.every(row => row.textContent.includes("config"));
        },
        { timeout: 16000 }
      );
      assert.ok(requests.some(url => /\/api\/admin\/audit\?.*resource=config/.test(url)));
      await page.$eval("#audit-filter-q", input => {
        input.value = "ui3-browser-12";
      });
      await page.$eval("[data-admin-panel] form", form => form.requestSubmit());
      await page.waitForFunction(() => {
        const rows = [...document.querySelectorAll("table[data-ui3-audit] tbody tr[data-audit-id]")];
        return rows.length === 1 && rows[0].textContent.includes("ui3-browser-12");
      });
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 0);
      await page.waitForSelector('[data-admin-tab="users"]', {
        timeout: 12000
      });
      await page.$eval('[data-admin-tab="users"]', link => link.click());
      await page.waitForSelector("[data-admin-users-body]", { timeout: 14000 });
      assert.equal(await page.evaluate(() => App.socket.listeners("admin:audit").length), 0);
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
  }
);
