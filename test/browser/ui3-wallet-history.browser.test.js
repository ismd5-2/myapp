"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Wallet = require("../../models/Wallet");
const WalletTransaction = require("../../models/WalletTransaction");
const Config = require("../../models/Config");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 wallet history uses one cursor pager, keeps revision-safe realtime refresh and cleans up",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_wallet_history" });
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
        { key: "table_presentation", value: { global: { mode: "scroll", batchSize: 10 } }, type: "object" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const user = await User.create({
        name: "UI3 Wallet Owner",
        username: "ui3_wallet_owner",
        email: "ui3-wallet-owner@example.invalid",
        passwordHash: "unused",
        role: "user"
      });
      await Wallet.create({ user: user._id, balance: 27000, revision: 1 });
      await WalletTransaction.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          user: user._id,
          actor: user._id,
          sequence: i + 1,
          type: "credit",
          amount: 1000,
          balanceBefore: i * 1000,
          balanceAfter: (i + 1) * 1000,
          reason: "UI3 fixture " + (i + 1),
          idempotencyKey: "ui3-wallet-fixture-" + (i + 1),
          fingerprint: "fixture-" + (i + 1)
        }))
      );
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
        if (req.url().includes("/api/wallet/transactions?")) urls.push(req.url());
      });
      await page.setViewport({ width: 390, height: 760 });
      const session = await services.auth.createSession(user, { get: () => "UI3 fixture", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/wallet", { waitUntil: "domcontentloaded" });
      const rows = "[data-wallet-history] tr[data-transaction-id]";
      await page.waitForFunction(
        selector => document.querySelectorAll(selector).length === 10,
        { timeout: 22000 },
        rows
      );
      assert.equal(await page.$eval(rows, tr => tr.children[1].textContent.includes("#27")), true);
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
      await page.$eval(rows + ":last-child", tr => tr.scrollIntoView({ block: "end" }));
      for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1200 });
      await page.waitForFunction(selector => document.querySelectorAll(selector).length > 10, { timeout: 15000 }, rows);
      assert.ok(urls.some(url => url.includes("before=18")));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.waitForFunction(() => App.socket?.connected, { timeout: 10000 });
      await Wallet.updateOne({ user: user._id }, { $set: { balance: 30000, revision: 2 } });
      await WalletTransaction.create({
        user: user._id,
        actor: user._id,
        sequence: 28,
        type: "credit",
        amount: 3000,
        balanceBefore: 27000,
        balanceAfter: 30000,
        reason: "UI3 realtime update",
        idempotencyKey: "ui3-wallet-fixture-28",
        fingerprint: "fixture-28"
      });
      services.realtime.emitLocalUser(String(user._id), "wallet:changed", { userId: String(user._id) });
      await page.waitForFunction(
        selector => {
          const list = [...document.querySelectorAll(selector)];
          return list.length === 10 && list[0].children[1].textContent.includes("#28");
        },
        { timeout: 16000 },
        rows
      );
      assert.ok(await page.$eval("[data-wallet-balance]", el => el.textContent.includes("30.000")));
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-wallet-page]"), { timeout: 15000 });
      assert.equal(await page.evaluate(() => App.socket?.listeners("wallet:changed").length || 0), 0);
      assert.deepEqual(errors, []);
      await page.close();
      await Config.updateOne(
        { key: "table_presentation" },
        { $set: { value: { sections: { account: { mode: "page", pageSize: 10 } } } } }
      );
      const numbered = await browser.newPage();
      try {
        const reads = [];
        numbered.on("request", req => {
          if (req.url().includes("/api/wallet/transactions?")) reads.push(new URL(req.url()).searchParams);
        });
        await numbered.setCookie(...(await sessionCookies(base, session.token)));
        await numbered.goto(base + "/wallet", { waitUntil: "networkidle0" });
        await numbered.waitForFunction(selector => document.querySelectorAll(selector).length === 10, {}, rows);
        const footer = '[data-table-id="account.wallet-history"]';
        assert.equal(await numbered.$eval(footer + ' [data-table-page="last"]', el => el.textContent), "Cuối");
        await numbered.click(footer + ' [data-table-page="last"]');
        await numbered.waitForFunction(selector => document.querySelectorAll(selector).length === 8, {}, rows);
        assert.deepEqual(
          reads.map(query => query.get("page")),
          ["1", "3"]
        );
        const search = await numbered.$("[data-wallet-host] input[type=search][maxlength='100']");
        await search.type("UI3 fixture 1");
        await search.press("Enter");
        await numbered.waitForFunction(
          selector => document.querySelector(selector)?.cells[6]?.textContent === "UI3 fixture 19",
          {},
          rows
        );
        assert.deepEqual(
          reads.map(query => query.get("page")),
          ["1", "3", "1"]
        );
        assert.equal(reads.at(-1).get("q"), "UI3 fixture 1");
      } finally {
        await numbered.close();
      }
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
