"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");

test(
  "UI3 Explorer explicit database initialization, metadata/query/index paging and teardown matrix",
  {
    skip: !process.env.DB3_TEST_MONGO_URI && "requires disposable DB3_TEST_MONGO_URI",
    timeout: 240000
  },
  async () => {
    assert.match(process.env.DB3_TEST_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37039\/db3_ci\?/);
    await mongoose.connect(process.env.DB3_TEST_MONGO_URI, { dbName: "db3_ci_ui3_explorer" });
    const database = mongoose.connection.db.databaseName,
      prefix = "ui3_explorer_",
      collection = prefix + "00";
    let server, browser;
    const oldUrl = process.env.APP_URL;
    try {
      await mongoose.connection.dropDatabase();
      for (let i = 0; i < 27; i++)
        await mongoose.connection.db
          .collection(prefix + String(i).padStart(2, "0"))
          .insertOne({ status: "ready", token: "UI3_EXPLORER_PRIVATE" });
      await mongoose.connection.db.collection(collection).insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          status: "ready",
          name: "fixture " + i,
          token: "UI3_EXPLORER_PRIVATE"
        }))
      );
      for (let i = 0; i < 12; i++)
        await mongoose.connection.db
          .collection(collection)
          .createIndex({ ["extra" + i]: 1 }, { name: "fixture_index_" + i });
      await mongoose.connection.db.collection(collection).createIndex({ status: 1 }, { name: "status_1" });
      const admin = await User.create({
        name: "UI3 Explorer Admin",
        username: "ui3_explorer_admin",
        email: "ui3-explorer@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const reader = await User.create({
        name: "Metadata Reader",
        username: "ui3_explorer_reader",
        email: "ui3-meta@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["database.read"] },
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
      // Exercise scroll mode explicitly. The site default is now numbered pages.
      await require("../../models/Config").create({
        key: "table_presentation",
        type: "object",
        value: {
          tables: {
            "admin.database-collections": { mode: "scroll", batchSize: 25 },
            "admin.database-query": { mode: "scroll", batchSize: 10 },
            "admin.database-index-usage": { mode: "scroll", batchSize: 10 }
          }
        }
      });
      services.realtime.init(server);
      const session = await services.auth.createSession(admin, { get: () => "UI3 explorer", ip: "127.0.0.1" });
      const readerSession = await services.auth.createSession(reader, { get: () => "UI3 reader", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const rows = "[data-db-explorer] > section > .card tbody tr";
      // The managed pager scrolls its own viewport. If all rows fit, use its Load more control.
      const reachLastRow = element => {
        const viewport = element.closest(".table-responsive");
        if (viewport.scrollHeight > viewport.clientHeight) {
          element.scrollIntoView({ block: "end", behavior: "instant" });
        } else {
          const more = viewport.parentElement.querySelector("[data-table-id] > button:not([hidden]):enabled");
          if (!more) throw new Error("Missing Load more control");
          more.click();
        }
      };
      const url = origin + "/admin?tab=core&coreTab=explorer&db=" + database;
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const page = await browser.newPage(),
              requests = [],
              statuses = [];
            page.on("pageerror", e => errors.push(e.message));
            page.on("request", req => {
              if (req.url().includes("/database-explorer/"))
                requests.push({ url: req.url(), body: req.postData() ? JSON.parse(req.postData()) : null });
            });
            page.on("response", res => {
              if (res.url().includes("/database-explorer/collections?")) statuses.push(res.status());
            });
            await page.setViewport({ width, height: 844 });
            await page.setCookie(...(await sessionCookies(origin, session.token)), {
              name: "lang",
              value: lang,
              url: origin
            });
            const retry = lang === "en" && theme === "dark" && width === 320;
            if (retry) {
              let fail = true;
              await page.setRequestInterception(true);
              page.on("request", req => {
                if (fail && req.url().includes("/database-explorer/databases?")) {
                  fail = false;
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture metadata retry" })
                  });
                } else void req.continue();
              });
            }
            await page.goto(url, { waitUntil: "networkidle0" });
            if (retry) {
              await page.waitForSelector("[data-db-explorer] [data-app-infinite-status] button:not(.d-none)");
              assert.equal(
                requests.filter(x => x.url.includes("/collections?")).length,
                0,
                "no collections before valid metadata"
              );
              await page.$eval("[data-db-explorer] [data-app-infinite-status] button:not(.d-none)", x => x.click());
            }
            await page.waitForFunction(sel => document.querySelectorAll(sel).length === 25, {}, rows);
            assert.equal(
              requests.filter(x => x.url.includes("/collections?")).length,
              1,
              "one initialized collection request"
            );
            assert.ok(
              requests
                .filter(x => x.url.includes("/collections?"))
                .every(x => new URL(x.url).searchParams.get("database") === database)
            );
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            await (await page.$$('[data-db-explorer] input[type="search"]'))[1].type(prefix);
            await page.waitForFunction(
              sel =>
                document.querySelectorAll(sel).length === 25 &&
                [...document.querySelectorAll(sel)].every(x => x.cells[0].textContent.startsWith("ui3_explorer_")),
              {},
              rows
            );
            await page.$eval(rows + ":last-child", reachLastRow);
            await page.waitForFunction(sel => document.querySelectorAll(sel).length === 27, {}, rows);
            assert.ok(requests.some(x => x.url.includes("/collections?") && x.url.includes("cursor=25")));
            await page.evaluate(
              name =>
                [...document.querySelectorAll("[data-db-explorer] > section > .card tbody a")]
                  .find(x => x.textContent === name)
                  .click(),
              collection
            );
            await page.waitForSelector("[data-db-workbench] .btn-primary");
            await page.$eval("[data-db-workbench] .btn-primary", x => x.click());
            await page.waitForFunction(() => document.querySelectorAll("[data-db-workbench] tbody tr").length === 10);
            await page.$eval("[data-db-workbench] tbody tr:last-child", reachLastRow);
            await page.waitForFunction(() => document.querySelectorAll("[data-db-workbench] tbody tr").length > 10);
            assert.ok(requests.some(x => x.url.endsWith("/workbench/query") && /^dbq1\./.test(x.body.cursor)));
            await page.$eval('[data-db-workbench] [data-mode="indexes"]', x => x.click());
            await page.waitForFunction(() => document.querySelectorAll("[data-db-workbench] tbody tr").length === 14);
            await page.$eval('[data-db-workbench] [data-mode="advisor"]', x => x.click());
            await page.waitForFunction(() => document.querySelectorAll("[data-db-index-usage] tbody tr").length === 10);
            await page.$eval("[data-db-index-usage] tbody tr:last-child", reachLastRow);
            await page.waitForFunction(() => document.querySelectorAll("[data-db-index-usage] tbody tr").length === 14);
            assert.ok(requests.some(x => x.url.includes("/advisor/usage?") && x.url.includes("cursor=10")));
            assert.equal(
              await page.$eval("[data-db-explorer]", x => x.textContent.includes("UI3_EXPLORER_PRIVATE")),
              false
            );
            assert.ok(
              statuses.every(x => x === 200),
              "no invalid initialization or pagination response"
            );
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + "/" + theme + "/" + width
            );
            if (retry) {
              await page.evaluate(() => {
                const request = App.request;
                window.ui3InitialAborted = false;
                window.ui3CollectionAfterLeave = false;
                App.request = (url, options) => {
                  if (url.includes("/database-explorer/databases?")) {
                    options.signal.addEventListener("abort", () => {
                      window.ui3InitialAborted = true;
                    });
                    return new Promise(resolve => {
                      window.ui3ReleaseMetadata = () =>
                        resolve({ data: { items: [], total: 0, current: "db3_ci_ui3_explorer", nextCursor: null } });
                    });
                  }
                  if (url.includes("/database-explorer/collections?")) window.ui3CollectionAfterLeave = true;
                  return request(url, options);
                };
              });
              // Re-enter through the actual Admin tabs, rather than replacing the document.
              await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
              await page.waitForFunction(() => !document.querySelector("[data-db-explorer]"));
              await page.evaluate(() => document.querySelector('[data-admin-tab="core"]').click());
              await page.waitForSelector('[data-core-tab="explorer"]');
              await page.$eval('[data-core-tab="explorer"]', x => x.click());
              await page.waitForFunction(() => typeof window.ui3ReleaseMetadata === "function");
              await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
              await page.waitForFunction(() => !document.querySelector("[data-db-explorer]"));
              await page.evaluate(() => window.ui3ReleaseMetadata());
              assert.equal(await page.evaluate(() => window.ui3InitialAborted), true);
              assert.equal(await page.evaluate(() => window.ui3CollectionAfterLeave), false);
            }
            await page.close();
            console.log("PASS Explorer/Workbench matrix", lang, theme, width);
          }
      const page = await browser.newPage();
      await page.setCookie(...(await sessionCookies(origin, readerSession.token)));
      await page.goto(url, { waitUntil: "networkidle0" });
      await page.waitForSelector(rows);
      await (await page.$$('[data-db-explorer] input[type="search"]'))[1].type(collection);
      await page.waitForFunction(
        name => [...document.querySelectorAll("[data-db-explorer] tbody a")].some(x => x.textContent === name),
        {},
        collection
      );
      await page.evaluate(
        name => [...document.querySelectorAll("[data-db-explorer] tbody a")].find(x => x.textContent === name).click(),
        collection
      );
      assert.equal(await page.$("[data-db-workbench]"), null);
      assert.equal(await page.$("[data-db-documents]"), null);
      await page.close();
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
