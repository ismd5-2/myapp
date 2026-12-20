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
      { key: "site_language", value: "vi", type: "string" },
      {
        key: "table_presentation",
        value: { tables: { "admin.analytics-visitors": { mode: "scroll", batchSize: 25 } } },
        type: "object"
      }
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
      Array.from({ length: 3100 }, (_, i) => ({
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
    await page.waitForFunction(sel => document.querySelector(sel)?.children.length === 50, { timeout: 20000 }, body);
    const translationReads = () => requests.filter(url => url.includes("/api/system/translations")).length;
    const initialTranslationReads = translationReads();
    const first = await page.evaluate(
      sel => ({
        rows: document.querySelector(sel)?.children.length,
        numbered: window.jQuery.fn.DataTable.isDataTable(document.querySelector(sel)?.closest("table")),
        total: document.querySelector("[data-users-count]")?.textContent,
        summary: document.querySelectorAll("[data-user-summary] .card").length,
        helper: typeof App.ui.dataTable,
        overflow: document.documentElement.scrollWidth > innerWidth + 1
      }),
      body
    );
    assert.equal(first.numbered, true);
    assert.equal(first.helper, "function");
    assert.equal(first.rows, 50);
    assert.equal(Number(first.total), 3101);
    assert.ok(first.summary >= 1);
    assert.equal(first.overflow, false);
    const layout = await page.$eval(body, rows => {
      const table = rows.closest("table");
      const viewport = table.closest(".table-responsive");
      const labels = table.querySelectorAll("th, tbody tr:first-child :is(.badge, [data-bs-toggle=dropdown])");
      const wrapped = Array.from(labels).filter(label => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getBoundingClientRect().height > parseFloat(getComputedStyle(label).lineHeight) + 1;
      });
      viewport.scrollLeft = viewport.scrollWidth;
      const action = rows.querySelector("[data-bs-toggle=dropdown]").getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      const reached = viewport.scrollLeft > 0 && action.left >= bounds.left && action.right <= bounds.right + 1;
      viewport.scrollLeft = 0;
      return { wrapped: wrapped.map(label => label.textContent), reached };
    });
    assert.deepEqual(layout, { wrapped: [], reached: true });
    const readPages = () =>
      requests.filter(url => url.includes("/api/admin/users?")).map(url => new URL(url).searchParams.get("page"));
    assert.deepEqual(readPages(), ["1"]);
    assert.ok(requests.some(url => url.includes("page=1") && url.includes("limit=50")));
    await page.$eval('form input[type="number"][max="63"]', input => {
      input.value = "30";
      input.form.requestSubmit();
    });
    await page.waitForFunction(() => document.querySelector("[data-table-page=current]")?.textContent === "30");
    assert.deepEqual(readPages(), ["1", "30"]);
    assert.equal(await page.$$eval(body + " tr", rows => rows.length), 50);
    await page.$eval("[data-admin-search]", el => {
      el.value = "ui3-user-27@example.invalid";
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
    assert.ok(
      requests.some(url => {
        const query = new URL(url).searchParams;
        return query.get("page") === "1" && query.get("q") === "ui3-user-27@example.invalid";
      })
    );
    const rowMenu = body + ' tr [data-bs-toggle="dropdown"]';
    await page.locator(rowMenu).click();
    const entries = body + " tr .dropdown-menu.show .dropdown-item";
    await page.waitForSelector(entries, { visible: true });
    assert.equal(await page.$$eval(entries, buttons => buttons.length), 2);
    await page.locator(entries + ":first-child").click();
    await page.waitForSelector(".app-editor-modal.show #admin-user-panel-activity");
    await page.keyboard.press("Escape");
    await page.waitForSelector(".app-editor-modal.show", { hidden: true });
    await page.$eval("[data-admin-search]", el => {
      el.value = "ui3-user-2@example.invalid";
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
    await page.$eval("[data-admin-search]", el => {
      el.value = "no-user-expected@example.invalid";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        document.querySelector("[data-users-search-message]")?.textContent === App.t("frontend.users.search_no_match")
    );
    await page.focus("[data-users-clear-filters]");
    await page.keyboard.press("Enter");
    await page.waitForFunction(sel => document.querySelector(sel)?.children.length === 50, {}, body);
    assert.equal(await page.$eval("[data-admin-search]", el => el.value), "");
    await page.locator("[data-admin-mobile-toggle]").click();
    await page.waitForSelector("[data-admin-mobile-drawer].show");
    await page.locator('[data-admin-mobile-view="analytics"]').click();
    await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "analytics");
    await page.waitForFunction(
      () => document.querySelector("[data-analytics-visitors]")?.closest("table")?.dataset.appInfiniteRemote === "1"
    );
    const analyticsTranslationReads = translationReads();
    const today = '[data-analytics-period="1"]';
    const fifteenDays = '[data-analytics-period="15"]';
    await page.locator(today).click();
    await page.waitForSelector(today + '[aria-pressed="true"]');
    await page.focus(fifteenDays);
    await page.keyboard.press("Enter");
    await page.waitForSelector(fifteenDays + '[aria-pressed="true"]');
    assert.equal(await page.$eval(fifteenDays, el => document.activeElement === el), true);
    assert.equal(await page.$eval(today, el => el.getAttribute("aria-pressed")), "false");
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
