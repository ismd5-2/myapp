"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");

const uri = process.env.DB2_TEST_MONGO_URI || "";
test(
  "DB2 Chromium: Metronic collection drill-down, masked JSON, vi/en mobile responsive",
  {
    skip: uri ? false : "requires disposable DB2_TEST_MONGO_URI",
    timeout: 120000
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37029\/db2_ci\?/.test(uri)) throw Error("Unsafe browser Mongo URI");
    await mongoose.connect(uri, { dbName: "db2_ci_browser", serverSelectionTimeoutMS: 10000 });
    const connection = mongoose.connection;
    let server;
    let browser;
    const oldUrl = process.env.APP_URL;
    try {
      await connection.dropDatabase();
      await connection.db.collection("db2_records").insertOne({
        name: "Visible value",
        password: "DB2_TOP_SECRET",
        nested: { note: "sample" }
      });
      const user = await User.create({
        name: "DB2 Browser Admin",
        username: "db2_browser_admin",
        email: "db2-browser@example.invalid",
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
      const session = await services.auth.createSession(user, { get: () => "DB2 Browser", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage(),
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      for (const [lang, width] of [
        ["vi", 1280],
        ["en", 390]
      ]) {
        await page.setViewport({ width, height: 844, isMobile: width < 500, hasTouch: width < 500 });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=core&coreTab=explorer", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelector("[data-db-explorer] tbody tr a"), { timeout: 60000 });
        const collectionSearch = (await page.$$("[data-db-explorer] input[type=search]"))[1];
        await collectionSearch.type("db2_records");
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll("[data-db-explorer] tbody tr a")].some(a => a.textContent === "db2_records"),
          { timeout: 30000 }
        );
        await page.evaluate(() => {
          const link = [...document.querySelectorAll("[data-db-explorer] tbody tr a")].find(
            a => a.textContent === "db2_records"
          );
          if (!link) throw Error("Collection not found");
          link.click();
        });
        await page.waitForSelector("[data-db-documents] tbody tr", { timeout: 30000 });
        await page.click("[data-db-documents] tbody tr td:first-child a");
        await page.waitForFunction(
          () => {
            const card = document.querySelector("[data-db-documents]");
            return card && card.querySelector("pre")?.textContent.includes("Visible value");
          },
          { timeout: 30000 }
        );
        const result = await page.evaluate(() => {
          const table = document.querySelector("[data-db-documents]");
          return {
            visibleText: table.textContent,
            preview: table.querySelector("pre")?.textContent,
            textarea: !!table.querySelector("textarea"),
            topNav: document.querySelector('[data-core-tab="explorer"]')?.tagName,
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1
          };
        });
        assert.equal(result.topNav, "A");
        assert.equal(result.textarea, true);
        assert.equal(result.overflow, false);
        assert.match(result.preview, /\[REDACTED\]/);
        assert.doesNotMatch(result.visibleText, /DB2_TOP_SECRET/);
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await connection.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
