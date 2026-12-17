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
const SystemLog = require("../../models/SystemLog");
const EmailOutbox = require("../../models/EmailOutbox");
const EmailLog = require("../../models/EmailLog");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Outbox, Audit and System Logs page through history and correlate detail at mobile viewport",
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
        {
          key: "table_presentation",
          value: { tables: { "admin.audit": { pageSize: 10 }, "admin.system-logs": { pageSize: 10 } } },
          type: "object"
        }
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
      const sentEmail = await EmailLog.create({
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
          requestId: "ui3-browser-" + i,
          changes: [{ field: "retentionDays", before: 30, after: 90 }]
        }))
      );
      const [related] = await SystemLog.insertMany(
        Array.from({ length: 51 }, (_, i) => ({
          time: new Date("2026-11-28T05:10:00Z"),
          level: "warn",
          message: i < 2 ? "journal.same.event" : "journal.other.event",
          requestId: i < 2 ? "ui3-browser-12" : "system-" + i,
          nodeId: i % 2 === 0 ? "phase2-a" : "phase2-b",
          serviceRole: "web",
          releaseSha: "a".repeat(40),
          causeKey: (i < 2 ? "b" : "c").repeat(64),
          details: { error: { stack: "test-only stack" } }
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
        if (/\/api\/admin\/(outbox|audit|system\/logs)(?:\?|\/)/.test(req.url())) requests.push(req.url());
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
      await page.waitForFunction(() => document.querySelector("[data-admin-root]")?.dataset.adminView === "emails");
      const sentDetail = `[data-email-rows] tr[data-email-id="${sentEmail._id}"] button`;
      await page.waitForSelector(sentDetail, { visible: true });
      // A user can scroll the horizontally overflowing mobile table. Center the
      // exact control rather than clicking under a sticky header during navigation.
      await page.$eval(sentDetail, button => button.scrollIntoView({ block: "center", inline: "center" }));
      await page.waitForFunction(
        selector => {
          const button = document.querySelector(selector);
          if (!button) return false;
          const rect = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        },
        {},
        sentDetail
      );
      await page.locator(sentDetail).click();
      await page.waitForFunction(() =>
        document.querySelector("[data-sent-email-detail].show")?.textContent.includes("Sent message body")
      );
      assert.equal(await page.$eval("[data-sent-email-detail] iframe", frame => frame.getAttribute("sandbox")), "");
      await page.keyboard.press("Escape");
      await page.waitForSelector("[data-sent-email-detail]", { hidden: true });
      assert.ok(await page.$eval(sentDetail, button => document.activeElement === button));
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
      assert.ok(requests.some(url => /view=summary/.test(url)));
      assert.equal(
        requests.some(url => /\/api\/admin\/audit\//.test(url)),
        false
      );
      const detail = "tr[data-audit-id] details.d-md-none";
      await page.$eval(detail + " summary", control => control.click());
      await page.waitForFunction(
        selector => document.querySelector(selector)?.textContent.includes("retentionDays"),
        { timeout: 16000 },
        detail
      );
      await page.waitForFunction(() => App.socket.connected);
      services.realtime.emitLocalAdmins("admin:audit", { id: "journal-fixture" });
      await page.waitForFunction(() =>
        [...document.querySelectorAll("[data-admin-panel] button")].some(
          button => button.textContent === App.t("admin_journals.new_entries")
        )
      );
      assert.equal(await page.$eval(detail, el => el.open), true);
      assert.notEqual(await page.evaluate(() => App.t("admin_journals.new_entries")), "admin_journals.new_entries");
      const linked = await page.$eval(detail + ' a[href*="tab=logs"]', link => link.href);
      await page.goto(linked, { waitUntil: "domcontentloaded" });
      const logs = "[data-admin-system-logs]";
      await page.waitForFunction(
        sel => document.querySelectorAll(sel + " [data-log-key]").length === 2,
        { timeout: 16000 },
        logs
      );
      assert.equal(await page.$eval('[name="requestId"]', field => field.value), "ui3-browser-12");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
      await page.$eval(logs + ' [data-log-key="' + related._id + '"] button', control => control.click());
      await page.waitForSelector(".app-editor-modal.show pre");
      assert.match(await page.$eval(".app-editor-modal.show pre", pre => pre.textContent), /test-only stack/);
      assert.match(
        await page.$eval('.app-editor-modal.show a[href*="tab=audit"]', a => a.href),
        /tab=audit&requestId=ui3-browser-12$/
      );
      await page.keyboard.press("Escape");
      await page.waitForSelector(".app-editor-modal", { hidden: true });
      await page.$eval('[name="requestId"]', field => {
        field.value = "";
      });
      await page.$eval("form.admin-operation-toolbar", form => form.requestSubmit());
      const logsFooter = '[data-table-id="admin.system-logs"]';
      await page.waitForSelector(logsFooter + ' [data-table-page="last"]:enabled');
      await page.$eval(logsFooter + ' [data-table-page="last"]', button => button.click());
      await page.waitForFunction(
        (footer, rows) =>
          document.querySelector(footer + ' [aria-current="page"]')?.textContent === "6" &&
          document.querySelectorAll(rows + " [data-log-key]").length === 1,
        { timeout: 16000 },
        logsFooter,
        logs
      );
      await page.select('[name="view"]', "groups");
      await page.$eval("form.admin-operation-toolbar", form => form.requestSubmit());
      await page.waitForFunction(
        selector =>
          Array.from(document.querySelectorAll(selector + " button")).some(
            button => button.textContent === App.t("admin_journal_v2.open_group_records")
          ),
        { timeout: 16000 },
        logs
      );
      const groupButtons = await page.$$(logs + " button");
      assert.equal(groupButtons.length, 2);
      await page.evaluate(selector => {
        const row = [...document.querySelectorAll(selector + " tr")].find(item =>
          item.textContent.includes("journal.same.event")
        );
        row.querySelector("button").click();
      }, logs);
      await page.waitForFunction(
        sel => document.querySelectorAll(sel + " [data-log-key]").length === 2,
        { timeout: 16000 },
        logs
      );
      assert.match(await page.$eval(logs, body => body.textContent), /phase2-a/);
      assert.match(await page.$eval(logs, body => body.textContent), /phase2-b/);
      await page.evaluate(() => App.socket.disconnect());
      await page.waitForFunction(() =>
        [...document.querySelectorAll("[data-admin-panel] .bullet-dot")].some(
          dot => dot.getAttribute("aria-label") === App.t("activity.offline")
        )
      );

      await page.waitForSelector('[data-admin-tab="users"]', {
        timeout: 12000
      });
      await page.$eval('[data-admin-tab="users"]', link => link.click());
      await page.waitForSelector("[data-admin-users-body]", { timeout: 14000 });
      assert.equal(await page.evaluate(() => App.socket.listeners("admin:audit").length), 0);
      assert.equal(await page.evaluate(() => App.socket.listeners("system:log").length), 0);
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
