"use strict";
const { sessionCookies } = require("../helpers/core-client");

const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const cluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test("UI3 Admin Users shared paging, API search reset, responsive and lifecycle", { timeout: 120000 }, async () => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_users" });
  await mongoose.connection.dropDatabase();
  const server = createApp().listen(0, "127.0.0.1");
  let browser;
  const originalUrl = process.env.APP_URL;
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
    const admin = await User.create({
      name: "UI3 Admin fixture",
      username: "ui3_admin",
      email: "ui3-admin@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    await User.insertMany(
      Array.from({ length: 27 }, (_, i) => ({
        name: "UI3 User " + String(i + 1).padStart(2, "0"),
        username: "ui3_user_" + String(i + 1).padStart(2, "0"),
        email: "ui3-user-" + (i + 1) + "@example.invalid",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      }))
    );
    browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    const requests = [];
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", req => {
      if (
        req.url().includes("/api/admin/users?") ||
        req.url().includes("/api/admin/analytics/visitors?") ||
        req.url().includes("/api/system/translations")
      )
        requests.push(req.url());
    });
    await page.setViewport({ width: 390, height: 844 });
    const session = await services.auth.createSession(admin, { get: () => "UI3 browser fixture", ip: "127.0.0.1" });
    await page.setCookie(...(await sessionCookies(base, session.token)));
    await page.goto(base + "/admin?tab=users", { waitUntil: "domcontentloaded" });
    const body = "[data-admin-users-body]";
    await page.waitForSelector(body + " tr", { timeout: 20000 });
    const translationReads = () => requests.filter(url => url.includes("/api/system/translations")).length;
    const initialTranslationReads = translationReads();
    const first = await page.evaluate(
      sel => ({
        rows: document.querySelector(sel)?.children.length,
        remote: document.querySelector(sel)?.closest("table")?.dataset.appInfiniteRemote,
        total: document.querySelector("[data-users-count]")?.textContent,
        summary: document.querySelectorAll("[data-user-summary] .card").length,
        helper: typeof App.ui.remoteTable,
        overflow: document.documentElement.scrollWidth > innerWidth + 1
      }),
      body
    );
    assert.equal(first.remote, "1");
    assert.equal(first.helper, "function");
    assert.equal(first.rows, 10);
    assert.ok(Number(first.total) >= 28);
    assert.ok(first.summary >= 1);
    assert.equal(first.overflow, false);
    assert.ok(requests.some(url => url.includes("page=1") && url.includes("limit=10")));
    await page.$eval(body, el => el.scrollIntoView({ block: "end" }));
    await page.mouse.wheel({ deltaY: 1100 });
    await page.waitForFunction(sel => document.querySelector(sel)?.children.length > 10, { timeout: 13000 }, body);
    assert.ok(requests.some(url => url.includes("page=2")));
    await page.$eval("[data-admin-search]", el => {
      el.value = "ui3_user_27";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      sel => {
        const rows = document.querySelectorAll(sel + " tr");
        return rows.length === 1 && rows[0].textContent.includes("ui3_user_27");
      },
      { timeout: 14000 },
      body
    );
    assert.ok(requests.some(url => url.includes("page=1") && url.includes("q=ui3_user_27")));
    await page.$eval("[data-admin-search]", el => {
      el.value = "ui3_user_02";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      sel => {
        const rows = document.querySelectorAll(sel + " tr");
        return rows.length === 1 && rows[0].textContent.includes("ui3_user_02");
      },
      { timeout: 14000 },
      body
    );
    assert.equal(translationReads(), initialTranslationReads);
    await page.locator("[data-admin-mobile-toggle]").click();
    await page.waitForSelector("[data-admin-mobile-drawer].show");
    await page.locator('[data-admin-mobile-view="analytics"]').click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "analytics");
    await page.waitForFunction(
      () => document.querySelector("[data-analytics-visitors]")?.closest("table")?.dataset.appInfiniteRemote === "1"
    );
    const analyticsTranslationReads = translationReads();
    assert.ok(requests.some(url => url.includes("/api/admin/analytics/visitors?") && url.includes("limit=25")));
    await page.$eval("[data-analytics-search]", element => {
      element.value = "ui3-visitor-query";
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      () => performance.getEntriesByType("resource").some(entry => entry.name.includes("q=ui3-visitor-query")),
      { timeout: 14000 }
    );
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
    assert.equal(translationReads(), analyticsTranslationReads);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser?.close();
    services.realtime.close();
    await cluster.stop();
    await cache.stop();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    process.env.APP_URL = originalUrl;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
});
