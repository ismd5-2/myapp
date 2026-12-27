"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const { sessionCookies } = require("../helpers/core-client");

test(
  "website calendar settings survive reload and override browser locale and time zone",
  { timeout: 150000 },
  async () => {
    const uri = process.env.UI3_COMPLETION_MONGO_URI || process.env.MONGO_URI || "";
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:(?:27017\/app_ci|37179\/app_ci\?directConnection=true)$/);
    await mongoose.connect(uri, { dbName: "app_ci_website_time" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previous = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: true },
        { key: "site_url", value: base }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const admin = await User.create({
        name: "Clock Admin",
        username: "clock_admin",
        email: "clock@example.invalid",
        role: "admin",
        passwordHash: "unused",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(admin, { get: () => "Clock browser", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      await page.emulateTimezone("Pacific/Honolulu");
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setCookie(...(await sessionCookies(base, session.token)), {
        name: "qit_cookie_consent",
        value: "v1_necessary",
        url: base
      });
      const stamp = () => page.evaluate(() => App.formatDateTime("2026-12-26T12:57:10.498Z"));
      for (const [lang, width, theme] of [
        ["vi", 320, "light"],
        ["en", 390, "dark"],
        ["vi", 1280, "dark"]
      ]) {
        await page.setCookie({ name: "lang", value: lang, url: base });
        await page.setViewport({ width, height: 900 });
        await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), theme);
        await page.goto(base + "/admin?tab=siteTime", { waitUntil: "domcontentloaded" });
        await page.waitForSelector('[data-admin-view="siteTime"]');
        await page.waitForSelector("#site-time-zone");
        assert.ok(await page.$('[data-admin-tab="system"][aria-current="page"]'));
        assert.ok(await page.$('[data-admin-breadcrumb] a[href="/admin?tab=systemGuide&guide=siteTime"]'));
        const section = "#admin-group-menu details[open]";
        assert.deepEqual(
          await page.$$eval(section + " [data-admin-subtab]", links =>
            links.map(link => link.dataset.adminSubtab).sort()
          ),
          ["configs", "languages", "siteTime", "smtp", "tables"]
        );
        assert.equal(
          await page.$eval(section + " summary", node => node.textContent.trim()),
          lang === "vi" ? "Cấu hình" : "Configuration"
        );
        assert.ok(await page.$('[data-admin-mobile-view="siteTime"][aria-current="page"]'));
        assert.equal(
          await page.$eval("#site-time-zone", el => el.labels[0].textContent),
          lang === "vi" ? "Múi giờ website" : "Website time zone"
        );
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        if (width === 320) {
          assert.equal(await stamp(), "26/12/2026 19:57:10");
          await page.select("#site-time-zone", "America/New_York");
          await page.select("#site-date-time-format", "YYYY-MM-DD HH:mm");
          const response = page.waitForResponse(
            res => res.url().endsWith("/api/admin/site-settings") && res.request().method() === "PUT"
          );
          await page.locator('[data-site-settings-save="siteTime"]').click();
          const result = await response;
          assert.equal(result.status(), 200);
          assert.deepEqual(Object.keys(JSON.parse(result.request().postData())).sort(), [
            "dateTimeFormat",
            "timeZone",
            "websiteRevision"
          ]);
          await page.waitForFunction(() => App.siteTime.settings().timeZone === "America/New_York");
        }
        assert.equal(await stamp(), "2026-12-26 07:57");
        assert.equal(await page.$eval("#site-time-zone", el => el.value), "America/New_York");
        assert.equal(await page.evaluate(() => App.siteTime.inputISO("2026-12-26T07:57")), "2026-12-26T12:57:00.000Z");
      }
      // Restoring a historical value changes only the draft until the operator saves it.
      const timeline = "[data-admin-panel] details.website-review";
      await page.locator(timeline + " summary").click();
      await page.locator(timeline + " > button").click();
      await page.locator(timeline + " .border-top > button").click();
      await page.locator(timeline + " .border-top div button").click();
      await page.locator(".swal2-confirm").click();
      await page.waitForFunction(() => document.querySelector("#site-time-zone").value === "Asia/Ho_Chi_Minh");
      assert.equal(await page.$eval("#site-date-time-format", el => el.value), "DD/MM/YYYY HH:mm:ss");
      assert.equal(await stamp(), "2026-12-26 07:57");
      assert.deepEqual(errors, []);
      const history = await require("../../services/websiteRevisions").list();
      assert.ok(history[0].changed.includes("timeZone") && history[0].changed.includes("dateTimeFormat"));
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      assert.equal(await stamp(), "2026-12-26 07:57");
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      process.env.APP_URL = previous;
    }
  }
);
