"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");
const uri = process.env.DB3_TEST_MONGO_URI || "";

test(
  "DB3 Chromium Metronic nav query/aggregation/indexes in vi/en 1280/390",
  {
    skip: uri ? false : "requires disposable DB3_TEST_MONGO_URI",
    timeout: 120000
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37039\/db3_ci\?/.test(uri)) throw Error("Unsafe browser fixture URI");
    await mongoose.connect(uri, { dbName: "db3_ci_browser", serverSelectionTimeoutMS: 10000 });
    const conn = mongoose.connection;
    let server, browser;
    const oldUrl = process.env.APP_URL;
    try {
      await conn.dropDatabase();
      await conn.db
        .collection("db3_records")
        .insertOne({ name: "Visible DB3", status: "ready", price: 10, token: "DB3_SECRET_VALUE" });
      await conn.db.collection("db3_records").insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          name: "DB3 page record " + String(i + 1).padStart(2, "0"),
          status: "ready",
          price: i + 1,
          token: "DB3_SECRET_VALUE"
        }))
      );
      for (let i = 0; i < 26; i++) await conn.db.createCollection("db3_extra_collection_" + String(i).padStart(2, "0"));
      const admin = await User.create({
        name: "DB3 Browser Admin",
        username: "db3_browser_admin",
        email: "db3-browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      services.realtime.init(server);
      const session = await services.auth.createSession(admin, { get: () => "DB3 Browser", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      for (const [lang, width] of [
        ["vi", 1280],
        ["en", 390]
      ]) {
        const page = await browser.newPage();
        page.on("pageerror", e => errors.push(e.message));
        await page.setViewport({ width, height: 844, isMobile: width < 500, hasTouch: width < 500 });
        await page.setCookie(
          { name: "auth_token", value: session.token, url: base, httpOnly: true },
          { name: "lang", value: lang, url: base }
        );
        await page.goto(base + "/admin?tab=core&coreTab=explorer", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-db-explorer] tbody tr", { timeout: 60000 });
        await page.waitForFunction(() => document.querySelectorAll("[data-db-explorer] tbody tr").length === 20, {
          timeout: 30000
        });
        assert.equal(
          await page.$eval("[data-db-explorer] tbody", tbody => tbody.closest("table").dataset.appInfiniteRemote),
          "1"
        );
        await page.$eval("[data-db-explorer] tbody tr:last-child", row => row.scrollIntoView({ block: "end" }));
        for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1100 });
        await page.waitForFunction(() => document.querySelectorAll("[data-db-explorer] tbody tr").length > 20, {
          timeout: 18000
        });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        const search = (await page.$$('[data-db-explorer] input[type="search"]'))[1];
        await search.type("db3_records");
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll("[data-db-explorer] tbody tr a")].some(a => a.textContent === "db3_records"),
          { timeout: 30000 }
        );
        await page.evaluate(() =>
          [...document.querySelectorAll("[data-db-explorer] tbody tr a")]
            .find(a => a.textContent === "db3_records")
            .click()
        );
        await page.waitForSelector("[data-db-workbench]", { timeout: 30000 });
        const state = await page.evaluate(() => {
          const wb = document.querySelector("[data-db-workbench]");
          const tabs = [...wb.querySelectorAll(".nav.nav-tabs a")];
          return {
            navTags: tabs.map(x => x.tagName),
            count: tabs.length,
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1
          };
        });
        assert.deepEqual(state.navTags, ["A", "A", "A", "A"]);
        assert.equal(state.count, 4);
        assert.equal(state.overflow, false);
        await page.evaluate(() => {
          const wb = document.querySelector("[data-db-workbench]");
          const input = wb.querySelector(".nav-tabs ~ div input");
          if (input) input.value = "";
        });
        // Query without a condition uses a safe generated empty filter.
        await page.evaluate(() =>
          document.querySelector("[data-db-workbench] .btn-primary").scrollIntoView({ block: "center" })
        );
        // Chromium mobile mouse/tap emulation did not dispatch clicks; activate directly here.
        // Physical-device touch acceptance remains unverified.
        if (width < 500) await page.$eval("[data-db-workbench] .btn-primary", x => x.click());
        else await page.click("[data-db-workbench] .btn-primary");
        await page.waitForFunction(() => document.querySelector("[data-db-workbench] tbody tr"), { timeout: 30000 });
        const masked = await page.$eval("[data-db-workbench]", x => x.textContent);
        assert.match(masked, /Visible DB3/);
        assert.doesNotMatch(masked, /DB3_SECRET_VALUE/);
        assert.equal(
          await page.$eval("[data-db-workbench] table", table => table.dataset.appInfiniteRemote),
          "1",
          "DB Query must have one remote paging owner"
        );
        await page.$eval("[data-db-workbench] tbody tr:last-child", el => el.scrollIntoView({ block: "end" }));
        await page.mouse.wheel({ deltaY: 1800 });
        await page.waitForFunction(() => document.querySelectorAll("[data-db-workbench] tbody tr").length > 10, {
          timeout: 18000
        });
        assert.equal(
          await page.$eval("[data-db-workbench] tbody tr", row => row.textContent.includes("DB3_SECRET_VALUE")),
          false
        );
        const links = await page.$$(" [data-db-workbench] .nav-tabs a");
        if (width < 500) await page.$eval('[data-db-workbench] .nav-tabs a[data-mode="aggregate"]', x => x.click());
        else await links[1].click();
        const agg = await page.$eval("[data-db-workbench]", x => x.textContent);
        assert.ok(agg.includes("Aggregation"));
        if (width < 500) await page.$eval('[data-db-workbench] .nav-tabs a[data-mode="indexes"]', x => x.click());
        else await links[2].click();
        await page.waitForFunction(() => document.querySelectorAll("[data-db-workbench] tbody tr").length > 0, {
          timeout: 30000
        });
        const indexes = await page.$eval("[data-db-workbench]", x => x.textContent);
        assert.match(indexes, /_id_/);
        await page.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await conn.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
