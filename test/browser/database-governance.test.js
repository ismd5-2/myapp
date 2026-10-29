"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");

const uri = process.env.DB4_TEST_MONGO_URI || "";
test(
  "DB4 Chromium: Metronic backup/approvals/audit tabs, DB2 snapshot prefill, vi/en responsive",
  {
    skip: uri ? false : "requires disposable DB4_TEST_MONGO_URI",
    timeout: 120000
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37049\/db4_ci\?/.test(uri)) throw Error("Refuse non-isolated fixture URI");
    await mongoose.connect(uri, { dbName: "db4_ci_browser", serverSelectionTimeoutMS: 10000 });
    const connection = mongoose.connection;
    let browser, server;
    const previousUrl = process.env.APP_URL;
    try {
      await connection.dropDatabase();
      const item = await connection.db
        .collection("db4_browser_records")
        .insertOne({ name: "Sample DB4", token: "SECRET_DB4" });
      const user = await User.create({
        name: "DB4 Browser",
        username: "db4_browser",
        email: "db4_browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const origin = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = origin;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: origin,
        site_language: "vi"
      });
      services.realtime.init(server);
      const session = await services.auth.createSession(user, { get: () => "DB4 Browser", ip: "127.0.0.1" });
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
        await page.setCookie(...(await sessionCookies(origin, session.token)), {
          name: "lang",
          value: lang,
          url: origin
        });
        await page.goto(origin + "/admin?tab=core&coreTab=explorer", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-db-explorer] tbody tr", { timeout: 60000 });
        const search = (await page.$$(' [data-db-explorer] input[type="search"]'))[1];
        await search.type("db4_browser_records");
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll("[data-db-explorer] tbody tr a")].some(
              a => a.textContent === "db4_browser_records"
            ),
          { timeout: 30000 }
        );
        await page.evaluate(() =>
          [...document.querySelectorAll("[data-db-explorer] tbody tr a")]
            .find(a => a.textContent === "db4_browser_records")
            .click()
        );
        await page.waitForSelector("[data-db-governance]", { timeout: 30000 });
        await page.waitForFunction(() => document.querySelector("[data-db-governance] .row.g-3 > div"), {
          timeout: 30000
        });
        const before = await page.$eval("[data-db-governance]", x => ({
          tabs: [...x.querySelectorAll(".nav-tabs a")].map(y => y.tagName),
          content: x.textContent,
          overflow: document.documentElement.scrollWidth > innerWidth + 1
        }));
        assert.deepEqual(before.tabs, ["A", "A", "A"]);
        assert.equal(before.overflow, false);
        assert.match(before.content, lang === "vi" ? /Sao lưu/ : /Backup/);
        await page.evaluate(() => document.querySelector('[data-db-governance] [data-mode="approvals"]').click());
        const values = await page.evaluate(() => {
          window.dispatchEvent(
            new CustomEvent("database:restore-request", {
              detail: {
                database: "db4_ci_browser",
                collection: "db4_browser_records",
                id: '{"$oid":"aaaaaaaaaaaaaaaaaaaaaaaa"}',
                backupId: "bbbbbbbbbbbbbbbbbbbbbbbb",
                revision: "1".repeat(64)
              }
            })
          );
          const card = document.querySelector("[data-db-governance]");
          return [...card.querySelectorAll("input")].map(x => x.value);
        });
        assert.ok(values.includes('{"$oid":"aaaaaaaaaaaaaaaaaaaaaaaa"}'));
        assert.ok(values.includes("bbbbbbbbbbbbbbbbbbbbbbbb"));
        assert.ok(values.includes("1".repeat(64)));
        await page.evaluate(() => document.querySelector('[data-db-governance] [data-mode="audit"]').click());
        await page.waitForSelector("[data-db-governance] .table-responsive", { timeout: 10000 });
        assert.ok(
          await page.$eval(
            "[data-db-governance]",
            x => x.textContent.includes("Audit") || x.textContent.includes("kiểm toán")
          )
        );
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
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
    }
  }
);
