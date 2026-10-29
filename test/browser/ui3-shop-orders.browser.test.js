"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Order = require("../../models/CommerceOrder");
const Config = require("../../models/Config");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Shop Orders: 47 orders use cursor infinite scroll for User/Admin with realtime cleanup",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_shop_orders" });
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
      const [owner, admin] = await User.create([
        {
          name: "UI3 Orders Owner",
          username: "ui3_orders_owner",
          email: "orders-owner@example.invalid",
          passwordHash: "unused",
          role: "user"
        },
        {
          name: "UI3 Orders Admin",
          username: "ui3_orders_admin",
          email: "orders-admin@example.invalid",
          passwordHash: "unused",
          role: "admin"
        }
      ]);
      const makeOrder = i => ({
        user: owner._id,
        reference: "UI3-ORDER-" + String(i).padStart(3, "0"),
        status: "fulfilled",
        total: 100,
        payment: new mongoose.Types.ObjectId(),
        items: [{ kind: "digital", name: "UI3 digital item", quantity: 1, price: 100, delivery: "Safe receipt" }],
        idempotencyKey: "ui3-order-" + i,
        fingerprint: "fixture-" + i
      });
      await Order.insertMany(Array.from({ length: 47 }, (_, i) => makeOrder(i + 1)));
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      for (const [member, url, event] of [
        [owner, "/shop?tab=orders", "shop:changed"],
        [admin, "/admin?tab=commerce&shopTab=orders", "admin:commerce-changed"]
      ]) {
        const page = await browser.newPage();
        const urls = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("request", req => {
          if (req.url().includes("/orders")) urls.push(req.url());
        });
        await page.setViewport({ width: 390, height: 780 });
        const session = await services.auth.createSession(member, { get: () => "UI3 test", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, session.token)));
        await page.goto(base + url, { waitUntil: "domcontentloaded" });
        const rows = "[data-ui3-shop-orders] [data-shop-order]";
        await page.waitForFunction(sel => document.querySelectorAll(sel).length === 20, { timeout: 25000 }, rows);
        const tabState = await page.evaluate(() => {
          const selected = document.querySelector('[data-shop-tab][aria-selected="true"]');
          selected.focus();
          selected.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
          const focused = document.activeElement;
          const panel = document.getElementById(focused.getAttribute("aria-controls"));
          return {
            focusFirst: focused === document.querySelector("[data-shop-tab]"),
            selected: selected.getAttribute("aria-selected"),
            panel: panel?.getAttribute("role")
          };
        });
        assert.deepEqual(tabState, { focusFirst: true, selected: "true", panel: "tabpanel" });
        assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
        assert.ok(urls.some(url => /\/orders$/.test(url)));
        await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
        for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1500 });
        await page.waitForFunction(sel => document.querySelectorAll(sel).length > 20, { timeout: 15000 }, rows);
        assert.ok(urls.some(url => /\/orders\?before=[a-f0-9]{24}/.test(url)));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        if (member === owner) {
          await page.waitForFunction(() => App.socket?.connected, { timeout: 12000 });
          const extra = await Order.create(makeOrder(48));
          services.realtime.emitLocalUser(String(owner._id), "shop:changed", {});
          await page.waitForFunction(
            (sel, id) => {
              const all = [...document.querySelectorAll(sel)];
              return all.length === 20 && all[0]?.dataset.shopOrder === id;
            },
            { timeout: 15000 },
            rows,
            String(extra._id)
          );
        }
        await page.evaluate(() => App.navigate("/profile?tab=profile"));
        await page.waitForFunction(() => !document.querySelector("[data-ui3-shop-orders]"), { timeout: 15000 });
        assert.equal(await page.evaluate(name => App.socket?.listeners(name).length || 0, event), 0);
        await page.close();
      }
      assert.deepEqual(errors, []);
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
