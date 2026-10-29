"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");

const uri = process.env.DB5_TEST_MONGO_URI || "";
test(
  "DB5 Chromium vi desktop and en mobile: planner, usage and Metronic advisor tab",
  {
    skip: uri ? false : "requires disposable DB5_TEST_MONGO_URI",
    timeout: 120000
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37059\/db5_ci\?/.test(uri)) throw Error("Refuse non-isolated browser URI");
    await mongoose.connect(uri, { dbName: "db5_ci_browser", serverSelectionTimeoutMS: 10000 });
    const connection = mongoose.connection;
    let server, browser;
    const original = process.env.APP_URL;
    try {
      await connection.dropDatabase();
      await connection.db.collection("db5_browser_records").insertMany([
        { status: "ready", message: "Visible test", token: "NEVER_RETURN_DB5" },
        { status: "pending", message: "Other test", token: "NEVER_RETURN_DB5" }
      ]);
      await connection.db.collection("db5_browser_records").createIndex({ status: 1 }, { name: "status_1" });
      const admin = await User.create({
        name: "DB5 Browser",
        username: "db5_browser",
        email: "db5-browser@example.invalid",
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
      const session = await services.auth.createSession(admin, { get: () => "DB5 Browser", ip: "127.0.0.1" });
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
        page.on("pageerror", error => errors.push(error.message));
        await page.setViewport({ width, height: 844, isMobile: width < 500, hasTouch: width < 500 });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=core&coreTab=explorer", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-db-explorer] tbody tr", { timeout: 60000 });
        const search = (await page.$$(' [data-db-explorer] input[type="search"]'))[1];
        await search.type("db5_browser_records");
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll("[data-db-explorer] tbody tr a")].some(
              a => a.textContent === "db5_browser_records"
            ),
          { timeout: 30000 }
        );
        await page.evaluate(() =>
          [...document.querySelectorAll("[data-db-explorer] tbody tr a")]
            .find(a => a.textContent === "db5_browser_records")
            .click()
        );
        await page.waitForSelector('[data-db-workbench] a[data-mode="advisor"]', { timeout: 30000 });
        const tabs = await page.$$eval("[data-db-workbench] .nav-tabs a", nodes => nodes.map(x => x.tagName));
        assert.deepEqual(tabs, ["A", "A", "A", "A"]);
        await page.$eval('[data-db-workbench] a[data-mode="advisor"]', x => x.click());
        await page.waitForFunction(() => document.querySelector("[data-db-workbench] .btn-primary"), {
          timeout: 12000
        });
        await page.evaluate(() => {
          const root = document.querySelector("[data-db-workbench]");
          root.querySelector(".btn-light-primary").click();
          const controls = root
            .querySelector(".row.g-2 input, .row.g-2 select")
            .closest(".row.g-2")
            .querySelectorAll("input,select");
          controls[0].value = "status";
          controls[1].value = "eq";
          controls[2].value = "string";
          controls[3].value = "ready";
          root.querySelector(".btn-primary").click();
        });
        await page.waitForFunction(() => document.querySelector("[data-db-workbench] .badge")?.textContent, {
          timeout: 30000
        });
        await page.waitForSelector("[data-db-workbench] tbody tr", { timeout: 30000 });
        const text = await page.$eval("[data-db-workbench]", el => el.textContent);
        assert.match(text, /IXSCAN|COLLSCAN|FETCH/);
        assert.doesNotMatch(text, /NEVER_RETURN_DB5/);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        assert.equal(overflow, false);
        await page.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await connection.dropDatabase();
      await mongoose.disconnect();
      if (original === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = original;
    }
  }
);
