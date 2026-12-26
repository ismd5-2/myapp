"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { sessionCookies } = require("../helpers/core-client");
const createApp = require("../../app");
const services = require("../../services");
const Config = require("../../models/Config");
const User = require("../../models/User");
const Notification = require("../../models/Notification");
const Approval = require("../../models/LoginApproval");

test(
  "approval controls share the unread surface and display only the requesting device's location",
  {
    timeout: 120000,
    skip: !process.env.PASSKEY_BROWSER_BIN || !/^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/.test(process.env.MONGO_URI)
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_login_approval_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_time_zone", value: "Asia/Tokyo", type: "string" },
        { key: "site_date_time_format", value: "YYYY-MM-DD HH:mm", type: "string" }
      ]);
      await services.config.load();
      const user = await User.create({
        name: "Approval",
        username: "approval_test",
        email: "approval@example.invalid",
        passwordHash: "unused",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, { get: () => "browser", ip: "127.0.0.1" });
      const expiresAt = new Date(Date.now() + 600000);
      const approval = await Approval.create({
        user: user._id,
        challengeHash: "test",
        codeHash: "test",
        credentialHash: "test",
        ip: "2402:800:0:1::1",
        userAgent:
          "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36",
        expiresAt
      });
      const path = "/login-approvals/" + approval.id;
      const notice = {
        user: user._id,
        category: "security",
        titleKey: "login_security.request_title",
        messageKey: "login_security.request_message"
      };
      await Notification.create({
        ...notice,
        data: { approvalId: String(new mongoose.Types.ObjectId()), url: "/login-approvals/missing" }
      });
      await Notification.create({ ...notice, data: { approvalId: approval.id, url: path, expiresAt } });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.emulateTimezone("Asia/Ho_Chi_Minh");
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/profile", { waitUntil: "domcontentloaded" });
      for (const [lang, theme] of [
        ["vi", "light"],
        ["en", "dark"]
      ]) {
        await page.setCookie({ name: "lang", value: lang, url: base });
        await page.evaluate(value => localStorage.setItem("data-bs-theme", value), theme);
        const active = ".notification-approval.is-unread .notification-approval-actions";
        for (const width of [1280, 320, 390]) {
          await page.setViewport({ width, height: 844 });
          await page.goto(base + "/profile", { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => window.App?.navigate && !document.body.classList.contains("page-loading"));
          assert.equal(await page.$eval("html", el => el.lang), lang);
          assert.equal(await page.$eval("html", el => el.dataset.bsTheme), theme);
          await page.click(width === 1280 ? "[data-notification-toggle]" : '[data-mobile-tab="notifications"]');
          await page.waitForSelector(active + ' [data-notification-decision="true"]', { visible: true });
          await page.waitForSelector('#notification-inbox[aria-busy="false"]');
          await page.evaluate(() => document.fonts.ready);
          const checks = await page.$$eval(active, groups =>
            groups.map(group => {
              const row = group.closest(".notification-row");
              const rect = row.getBoundingClientRect();
              const buttons = [...group.children];
              return {
                count: buttons.length,
                inside: buttons.every(el => {
                  const r = el.getBoundingClientRect();
                  return r.left >= rect.left && r.right <= rect.right + 0.5 && r.bottom <= rect.bottom && r.height > 0;
                }),
                transparent: getComputedStyle(group).backgroundColor === "rgba(0, 0, 0, 0)",
                nested: !!row.querySelector("button button,button a")
              };
            })
          );
          assert.deepEqual(checks.map(g => g.count).sort(), [1, 3]);
          assert.ok(
            checks.every(g => g.inside && g.transparent && !g.nested),
            JSON.stringify(checks)
          );
        }
        await page.locator(active + " a").click();
        await page.waitForSelector("[data-approval-countdown]", { visible: true });
        await page.waitForFunction(() =>
          document.querySelector("[data-approval-location]")?.textContent.includes("Hanoi")
        );
        assert.equal(await page.$eval("[data-approval-device]", e => e.textContent), "Android · Chrome 159");
        assert.equal(await page.$eval("[data-approval-zone]", e => e.textContent), "Asia/Tokyo");
        assert.equal(
          await page.$eval("[data-approval-time]", el => App.formatDateTime(el.dateTime) === el.textContent),
          true
        );
        assert.doesNotMatch(await page.$eval("[data-login-approval]", el => el.textContent), /Mozilla\/5/);
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 844 });
          await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth, { timeout: 3000 });
          assert.ok(
            await page.$eval("[data-login-approval]", el => {
              const r = el.getBoundingClientRect();
              return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth;
            })
          );
        }
        await Notification.updateMany({ user: user._id }, { $set: { readAt: null } });
      }
      const reject = '[data-approval-decision="false"]';
      await page.click(reject);
      await page.waitForSelector(".swal2-cancel", { visible: true });
      await page.click(".swal2-cancel");
      await page.waitForSelector(".swal2-container", { hidden: true });
      assert.equal((await Approval.findById(approval.id)).state, "pending");
      await page.click(reject);
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForSelector('[data-login-approval][data-state="rejected"]');
      assert.equal((await Approval.findById(approval.id)).state, "rejected");
      assert.equal(await page.$eval(reject, el => el.getClientRects().length), 0);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
