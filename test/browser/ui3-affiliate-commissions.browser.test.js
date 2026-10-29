"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Commission = require("../../models/AffiliateCommission");
const Config = require("../../models/Config");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test("UI3 commission cursor pages 43 results on user/admin and reloads on realtime", { timeout: 120000 }, async () => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_affiliate_commissions" });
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
      { key: "site_language", value: "vi", type: "string" }
    ]);
    await services.config.load();
    services.realtime.init(server);
    const [owner, admin, buyer] = await User.create([
      {
        name: "UI3 Referrer",
        username: "ui3_referrer",
        email: "referrer@example.invalid",
        passwordHash: "unused",
        role: "user"
      },
      {
        name: "UI3 Admin",
        username: "ui3_aff_admin",
        email: "affadmin@example.invalid",
        passwordHash: "unused",
        role: "admin"
      },
      {
        name: "UI3 Buyer",
        username: "ui3_aff_buyer",
        email: "buyer@example.invalid",
        passwordHash: "unused",
        role: "user"
      }
    ]);
    await Commission.insertMany(
      Array.from({ length: 43 }, (_, i) => ({
        referrer: owner._id,
        buyer: buyer._id,
        order: new mongoose.Types.ObjectId(),
        reference: "UI3-COM-" + String(i + 1).padStart(3, "0"),
        amount: 1000,
        policy: [{ sku: "ui3", mode: "fixed", value: 1000, amount: 1000 }],
        status: "pending"
      }))
    );
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const failures = [];
    for (const [member, path, event] of [
      [owner, "/affiliate", "affiliate:changed"],
      [admin, "/admin?tab=affiliate", "admin:affiliate-changed"]
    ]) {
      const page = await browser.newPage();
      const urls = [];
      page.on("pageerror", error => failures.push(error.message));
      page.on("request", req => {
        if (req.url().includes("/commissions")) urls.push(req.url());
      });
      await page.setViewport({ width: 390, height: 790 });
      const session = await services.auth.createSession(member, { get: () => "UI3 fixture", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + path, { waitUntil: "domcontentloaded" });
      const rows = "[data-ui3-affiliate-commissions] [data-affiliate-commission]";
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 20, { timeout: 28000 }, rows);
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
      assert.ok(urls.some(url => url.includes("/commissions")));
      await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
      for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1550 });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length > 20, { timeout: 18000 }, rows);
      assert.ok(urls.some(url => /\/commissions\?before=[a-f0-9]{24}/.test(url)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      if (member === owner) {
        await page.waitForFunction(() => App.socket?.connected, { timeout: 13000 });
        const extra = await Commission.create({
          referrer: owner._id,
          buyer: buyer._id,
          order: new mongoose.Types.ObjectId(),
          reference: "UI3-COM-NEW",
          amount: 1000,
          policy: [],
          status: "pending"
        });
        services.realtime.emitLocalUser(String(owner._id), "affiliate:changed", { id: String(extra._id) });
        await page.waitForFunction(
          (sel, id) => {
            const all = [...document.querySelectorAll(sel)];
            return all.length === 20 && all[0]?.dataset.affiliateCommission === id;
          },
          { timeout: 15000 },
          rows,
          String(extra._id)
        );
      }
      await page.evaluate(() => App.navigate("/profile?tab=profile"));
      await page.waitForFunction(() => !document.querySelector("[data-ui3-affiliate-commissions]"), { timeout: 15000 });
      assert.equal(await page.evaluate(name => App.socket?.listeners(name).length || 0, event), 0);
      await page.close();
    }
    assert.deepEqual(failures, []);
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
});
