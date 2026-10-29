"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const WalletDeposit = require("../../models/WalletDeposit");
const Config = require("../../models/Config");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 deposits: 43 cards page on 80% scroll and refresh safely on realtime change",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_deposits" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const oldUrl = process.env.APP_URL;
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
          key: "wallet_deposit_settings",
          type: "object",
          value: { enabled: true, minimum: 100, maximum: 10000, hours: 24, instructions: "Fixture only" }
        }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const user = await User.create({
        name: "UI3 Deposits Owner",
        username: "ui3_deposits_owner",
        email: "ui3-deposits-owner@example.invalid",
        passwordHash: "unused",
        role: "user"
      });
      const future = new Date(Date.now() + 24 * 3600000);
      await WalletDeposit.insertMany(
        Array.from({ length: 43 }, (_, i) => ({
          user: user._id,
          amount: 100,
          reference: "UI3-D-" + String(i + 1).padStart(3, "0"),
          status: "pending",
          expiresAt: future,
          note: "UI3 isolated fixture " + i,
          instructions: "Fixture only",
          idempotencyKey: "ui3-deposit-" + i,
          fingerprint: "fixture-" + i
        }))
      );
      const admin = await User.create({
        name: "UI3 Deposits Admin",
        username: "ui3_deposits_admin",
        email: "ui3-deposits-admin@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const urls = [],
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", req => {
        if (req.url().includes("/api/wallet/deposits?")) urls.push(req.url());
      });
      await page.setViewport({ width: 390, height: 780 });
      const session = await services.auth.createSession(user, { get: () => "UI3 test", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/wallet/deposits", { waitUntil: "domcontentloaded" });
      const rows = "[data-deposit-page] article[data-deposit-id]";
      await page.waitForFunction(
        selector => document.querySelectorAll(selector).length === 20,
        { timeout: 23000 },
        rows
      );
      await page.waitForFunction(() => {
        const note = document.querySelector('[data-deposit-form="create"] textarea[name="note"]');
        return note?.hasAttribute("data-ui-autosize") && note.style.height && note.maxLength === 500;
      });
      await page.focus('[data-deposit-form="create"] textarea[name="note"]');
      await page.keyboard.type("UI7");
      assert.equal(await page.$eval('[data-deposit-form="create"] textarea[name="note"]', note => note.value), "UI7");
      await page.$eval('[data-deposit-form="create"] textarea[name="note"]', note => {
        note.value = "";
        note.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
      assert.equal(
        await page.evaluate(() =>
          [...document.querySelectorAll("button")].some(b => b.textContent === App.t("deposits.more"))
        ),
        false
      );
      await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
      for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1500 });
      await page.waitForFunction(selector => document.querySelectorAll(selector).length > 20, { timeout: 15000 }, rows);
      assert.ok(urls.some(url => /before=[a-f0-9]{24}/.test(url)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.waitForFunction(() => App.socket?.connected, { timeout: 10000 });
      const newer = await WalletDeposit.create({
        user: user._id,
        amount: 100,
        reference: "UI3-NEW",
        status: "pending",
        expiresAt: future,
        note: "UI3 newer",
        instructions: "Fixture only",
        idempotencyKey: "ui3-deposit-new",
        fingerprint: "fixture-new"
      });
      services.realtime.emitLocalUser(String(user._id), "deposit:changed", {
        id: String(newer._id),
        userId: String(user._id)
      });
      await page.waitForFunction(
        (selector, id) => {
          const records = [...document.querySelectorAll(selector)];
          return records.length === 20 && records[0]?.dataset.depositId === id;
        },
        { timeout: 15000 },
        rows,
        String(newer._id)
      );
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-deposit-page]"), { timeout: 15000 });
      assert.equal(await page.evaluate(() => App.socket?.listeners("deposit:changed").length || 0), 0);
      assert.deepEqual(errors, []);
      await page.close();
      const adminPage = await browser.newPage();
      adminPage.on("pageerror", error => errors.push(error.message));
      await adminPage.setViewport({ width: 390, height: 780 });
      const adminSession = await services.auth.createSession(admin, { get: () => "UI3 fixture", ip: "127.0.0.1" });
      await adminPage.setCookie(...(await sessionCookies(base, adminSession.token)));
      await adminPage.goto(base + "/admin?tab=deposits", { waitUntil: "domcontentloaded" });
      await adminPage.waitForFunction(() => document.querySelectorAll("[data-deposit-id]").length === 20, {
        timeout: 23000
      });
      assert.equal(await adminPage.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
      await adminPage.$eval("[data-deposit-id]:last-child", el => el.scrollIntoView({ block: "end" }));
      for (let i = 0; i < 3; i++) await adminPage.mouse.wheel({ deltaY: 1600 });
      await adminPage.waitForFunction(() => document.querySelectorAll("[data-deposit-id]").length > 20, {
        timeout: 16000
      });
      assert.equal(await adminPage.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await adminPage.close();
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
