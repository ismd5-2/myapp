"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const Revision = require("../../models/DatabaseDocumentRevision");
const services = require("../../services");

test(
  "UI3 documents and recoverable snapshots: paging, retry, abort, selection and responsive matrix",
  {
    skip: !process.env.DB2_TEST_MONGO_URI && "requires disposable DB2_TEST_MONGO_URI",
    timeout: 240000
  },
  async () => {
    const uri = process.env.DB2_TEST_MONGO_URI;
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37029\/db2_ci\?/);
    await mongoose.connect(uri, { dbName: "db2_ci_ui3_documents", serverSelectionTimeoutMS: 10000 });
    const database = mongoose.connection.db.databaseName;
    const collection = "ui3_documents_records";
    let browser, server;
    const oldUrl = process.env.APP_URL;
    try {
      await mongoose.connection.dropDatabase();
      await mongoose.connection.db.collection(collection).insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          name: "<img src=x onerror=alert(1)> record " + i,
          password: "UI3_PRIVATE_SECRET"
        }))
      );
      const admin = await User.create({
        name: "UI3 Documents Admin",
        username: "ui3_documents_admin",
        email: "ui3-docs@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const reader = await User.create({
        name: "UI3 Reader",
        username: "ui3_documents_reader",
        email: "ui3-reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["database.read", "database.documents.read"] },
        settings: { loginAlerts: false }
      });
      await Revision.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          database,
          collectionName: collection,
          documentId: JSON.stringify({ $oid: new mongoose.Types.ObjectId().toString() }),
          operation: "delete",
          before: { name: "snapshot " + i },
          actor: admin._id,
          expiresAt: new Date(Date.now() + 86400000),
          createdAt: new Date(Date.now() - i * 1000)
        }))
      );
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
      await require("../../models/Config").create({
        key: "table_presentation",
        type: "object",
        value: { tables: { "admin.database-documents": { mode: "scroll", batchSize: 10 } } }
      });
      services.realtime.init(server);
      const session = await services.auth.createSession(admin, { get: () => "UI3 docs", ip: "127.0.0.1" });
      const readerSession = await services.auth.createSession(reader, {
        get: () => "UI3 docs reader",
        ip: "127.0.0.1"
      });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const open = async (page, token, lang, width) => {
        await page.setViewport({ width, height: 844 });
        await page.setCookie(...(await sessionCookies(origin, token)), { name: "lang", value: lang, url: origin });
        await page.goto(origin + "/admin?tab=core&coreTab=explorer", { waitUntil: "networkidle0" });
        await page.waitForSelector('[data-db-explorer] input[type="search"]', { timeout: 30000 });
        await (await page.$$('[data-db-explorer] input[type="search"]'))[1].type(collection);
        await page.waitForFunction(
          name => [...document.querySelectorAll("[data-db-explorer] tbody a")].some(x => x.textContent === name),
          { timeout: 30000 },
          collection
        );
        await page.evaluate(
          name =>
            [...document.querySelectorAll("[data-db-explorer] tbody a")].find(x => x.textContent === name).click(),
          collection
        );
        await page.waitForFunction(() => document.querySelectorAll("[data-db-documents-table] tbody tr").length === 10);
      };
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const page = await browser.newPage();
            page.on("pageerror", e => errors.push(e.message));
            await open(page, session.token, lang, width);
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            const urls = [];
            page.on("request", req => {
              if (req.url().includes("/database-explorer/")) urls.push(req.url());
            });
            assert.equal(await page.$eval("[data-db-documents-table]", x => x.dataset.appInfiniteRemote), "1");
            await page.$eval("[data-db-documents-table] tbody tr:last-child", x => x.scrollIntoView({ block: "end" }));
            for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1200 });
            await page.waitForFunction(
              () => document.querySelectorAll("[data-db-documents-table] tbody tr").length > 10
            );
            assert.ok(urls.some(url => url.includes("/documents?") && url.includes("cursor=10")));
            assert.equal(
              await page.$eval(
                "[data-db-documents]",
                x => x.textContent.includes("UI3_PRIVATE_SECRET") || !!x.querySelector("img")
              ),
              false
            );
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-db-documents] button")]
                .find(x => x.textContent === App.t("database_explorer.recently_deleted"))
                .click()
            );
            await page.waitForSelector(".app-editor-modal.show [data-db-recoverable]", { visible: true });
            await page.waitForFunction(() => document.querySelectorAll("[data-db-recoverable] > div").length === 10);
            await page.$eval("[data-db-recoverable] > div:last-child", x => x.scrollIntoView({ block: "end" }));
            for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1200 });
            await page.waitForFunction(() => document.querySelectorAll("[data-db-recoverable] > div").length > 10);
            assert.ok(urls.some(url => url.includes("/recoverable?") && url.includes("cursor=10")));
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + "/" + theme + "/" + width
            );
            await page.$eval(".app-editor-modal.show .modal-header button", button => button.click());
            await page.waitForSelector(".app-editor-modal.show", { hidden: true });
            if (lang === "en" && theme === "dark" && width === 320) {
              let fail = true;
              await page.setRequestInterception(true);
              page.on("request", req => {
                if (fail && req.url().includes("/documents?")) {
                  fail = false;
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture retry" })
                  });
                } else void req.continue();
              });
              await page.evaluate(() => document.querySelector("[data-db-documents] .card-header button").click());
              await page.waitForSelector("[data-db-documents] [data-app-infinite-status] button:not(.d-none)");
              await page.$eval("[data-db-documents] [data-app-infinite-status] button", x => x.click());
              await page.waitForFunction(
                () => document.querySelectorAll("[data-db-documents-table] tbody tr").length === 10
              );
              await page.evaluate(() => {
                const request = App.request;
                window.ui3AbortSeen = false;
                let delay = true;
                App.request = (url, options) => {
                  if (delay && url.includes("/history?")) {
                    delay = false;
                    options.signal.addEventListener("abort", () => {
                      window.ui3AbortSeen = true;
                    });
                    return new Promise(resolve => {
                      window.ui3Release = () =>
                        resolve({
                          data: { items: [{ operation: "STALE_HISTORY_UI3", createdAt: new Date().toISOString() }] }
                        });
                    });
                  }
                  return request(url, options);
                };
                document.querySelector("[data-db-documents-table] tbody tr:first-child a").click();
              });
              await page.waitForFunction(() => typeof window.ui3Release === "function");
              await page.evaluate(() => {
                document.querySelector("[data-db-documents-table] tbody tr:nth-child(2) a").click();
                window.ui3Release();
              });
              assert.equal(await page.evaluate(() => window.ui3AbortSeen), true);
              assert.equal(
                await page.$eval("[data-db-documents]", x => x.textContent.includes("STALE_HISTORY_UI3")),
                false
              );
              await page.evaluate(() => {
                const request = App.request;
                window.ui3AbortSeen = false;
                App.request = (url, options) => {
                  if (url.includes("/recoverable?")) {
                    options.signal.addEventListener("abort", () => {
                      window.ui3AbortSeen = true;
                    });
                    return new Promise(resolve => {
                      window.ui3Release = () =>
                        resolve({ data: { items: [{ documentId: "STALE_DELETED_UI3" }], nextCursor: null } });
                    });
                  }
                  return request(url, options);
                };
                [...document.querySelectorAll("[data-db-documents] button")]
                  .find(x => x.textContent === App.t("database_explorer.recently_deleted"))
                  .click();
              });
              await page.waitForFunction(() => document.querySelector(".app-editor-modal.show [data-db-recoverable]"));
              await page.evaluate(() => {
                document.querySelector(".app-editor-modal.show .modal-header button").click();
                window.ui3Release();
              });
              assert.equal(await page.evaluate(() => window.ui3AbortSeen), true);
              assert.equal(
                await page.$eval("[data-db-documents]", x => x.textContent.includes("STALE_DELETED_UI3")),
                false
              );
              await page.screenshot({ path: "/tmp/ui3-documents-320-dark.png" });
              await page.evaluate(() => {
                const request = App.request;
                window.ui3AbortSeen = false;
                window.ui3PendingMain = false;
                App.request = (url, options) => {
                  if (url.includes("/documents?")) {
                    options.signal.addEventListener("abort", () => {
                      window.ui3AbortSeen = true;
                    });
                    return new Promise(resolve => {
                      window.ui3PendingMain = true;
                      window.ui3Release = () => resolve({ data: { items: [], nextCursor: null } });
                    });
                  }
                  return request(url, options);
                };
                document.querySelector("[data-db-documents] .card-header button").click();
              });
              await page.waitForFunction(() => window.ui3PendingMain);
              await page.evaluate(() => {
                document.querySelector('[data-admin-tab="users"]').click();
              });
              await page.waitForFunction(() => !document.querySelector("[data-db-documents]"));
              await page.evaluate(() => window.ui3Release());
              assert.equal(await page.evaluate(() => window.ui3AbortSeen), true);
            }
            await page.close();
            console.log("PASS documents matrix", lang, theme, width);
          }
      const page = await browser.newPage();
      await open(page, readerSession.token, "en", 390);
      assert.equal(
        await page.$eval(
          "[data-db-documents]",
          x => [...x.querySelectorAll(".card-header button")].filter(b => b.getClientRects().length > 0).length
        ),
        1
      );
      const denied = await fetch(
        origin +
          "/api/admin/core/database-explorer/governance/approvals?" +
          new URLSearchParams({ database, collection }),
        { headers: { Cookie: "auth_token=" + readerSession.token } }
      );
      assert.equal(denied.status, 403);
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
