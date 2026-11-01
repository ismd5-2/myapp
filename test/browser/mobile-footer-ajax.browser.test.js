"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");

test("mobile footer uses AJAX and does not refetch addon menu on every page", { timeout: 180000 }, async () => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_mobile_footer_ajax" });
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
      { key: "single_login_session", value: false, type: "boolean" },
      { key: "site_url", value: base, type: "string" }
    ]);
    await services.config.load();
    const user = await User.create({
      name: "Mobile",
      username: "mobile_ajax",
      email: "mobile@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const session = await services.auth.createSession(user, { get: () => "browser", ip: "127.0.0.1" });
    services.realtime.init(server);
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844 });
    await page.setCookie(...(await sessionCookies(base, session.token)));
    await page.evaluateOnNewDocument(() => {
      window.bootMarker = Math.random();
    });
    let addonCalls = 0;
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/api/addons") addonCalls++;
    });
    await page.goto(base + "/admin", { waitUntil: "networkidle0" });
    await page.waitForFunction(() => window.App?.navigate && !document.body.classList.contains("page-loading"));
    const boot = await page.evaluate(() => window.bootMarker);
    const initialCalls = addonCalls;
    for (const [tab, route] of [
      ["home", "/app"],
      ["profile", "/profile"],
      ["addons", "/addons/manage"],
      ["admin", "/admin"]
    ]) {
      await page.click(`[data-mobile-tab="${tab}"]`);
      await page.waitForFunction(
        route => location.pathname === route && !document.body.classList.contains("page-loading"),
        {},
        route
      );
      assert.equal(await page.evaluate(() => window.bootMarker), boot, route + " must keep document");
      assert.equal(await page.$eval(`[data-mobile-tab="${tab}"]`, el => el.getAttribute("aria-current")), "page");
    }
    // Only management reads the legacy list; the dashboard uses its BFF.
    assert.equal(addonCalls - initialCalls, 1);
    await page.evaluate(() => window.dispatchEvent(new Event("addons:changed")));
    await page.waitForFunction(() => document.querySelector("[data-user-addons-submenu]"));
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(addonCalls - initialCalls, 2);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
