"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const Approval = require("../../models/DatabaseRestoreApproval");
const Audit = require("../../models/AuditLog");
const services = require("../../services");

test(
  "UI3 DB governance: real Mongo paging, retry, abort, ACL and vi/en theme/viewport matrix",
  {
    skip: !process.env.DB4_TEST_MONGO_URI && "requires disposable DB4_TEST_MONGO_URI",
    timeout: 240000
  },
  async () => {
    const uri = process.env.DB4_TEST_MONGO_URI || "";
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37049\/db4_ci\?/);
    await mongoose.connect(uri, { dbName: "db4_ci_ui3_browser" });
    const database = mongoose.connection.db.databaseName;
    const collection = "ui3_governance_records";
    let browser, server;
    const previousUrl = process.env.APP_URL;
    try {
      await mongoose.connection.dropDatabase();
      await mongoose.connection.db.collection(collection).insertOne({ name: "fixture" });
      const user = await User.create({
        name: "UI3 DB Admin",
        username: "ui3_db_admin",
        email: "ui3-db@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const ordinary = await User.create({
        name: "UI3 DB User",
        username: "ui3_db_user",
        email: "ui3-db-user@example.invalid",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      });
      await Approval.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          database,
          collectionName: collection,
          documentId: String(i),
          backupId: "fixture-" + i,
          reason: "<img src=x onerror=alert(1)> approval " + i,
          requestedBy: user._id,
          expiresAt: new Date(Date.now() + 86400000),
          purgeAt: new Date(Date.now() + 90 * 86400000),
          createdAt: new Date(Date.now() - i * 1000)
        }))
      );
      await Audit.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          actor: user._id,
          action: "database.fixture." + i,
          resource: "database",
          target: database + "." + collection,
          requestId: "ui3-" + i,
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
        value: {
          tables: {
            "admin.database-approvals": { mode: "scroll", batchSize: 10 },
            "admin.database-governance-audit": { mode: "scroll", batchSize: 10 }
          }
        }
      });
      services.realtime.init(server);
      const session = await services.auth.createSession(user, { get: () => "UI3 DB", ip: "127.0.0.1" });
      const ordinarySession = await services.auth.createSession(ordinary, { get: () => "UI3 user", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const page = await browser.newPage();
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 844 });
            await page.setCookie(...(await sessionCookies(origin, session.token)), {
              name: "lang",
              value: lang,
              url: origin
            });
            await page.goto(origin + "/admin?tab=core&coreTab=explorer", { waitUntil: "networkidle0" });
            await page.waitForSelector("[data-db-explorer] tbody tr", { timeout: 30000 });
            await page.evaluate(theme => {
              document.documentElement.setAttribute("data-bs-theme", theme);
            }, theme);
            const search = (await page.$$('[data-db-explorer] input[type="search"]'))[1];
            await search.type(collection);
            await page.waitForFunction(
              name => [...document.querySelectorAll("[data-db-explorer] tbody tr a")].some(a => a.textContent === name),
              {},
              collection
            );
            await page.evaluate(
              name =>
                [...document.querySelectorAll("[data-db-explorer] tbody tr a")]
                  .find(a => a.textContent === name)
                  .click(),
              collection
            );
            await page.waitForSelector("[data-db-governance]");
            const urls = [];
            page.on("request", req => {
              if (req.url().includes("/governance/")) urls.push(req.url());
            });
            for (const endpoint of ["approvals", "audit"]) {
              await page.evaluate(
                name => document.querySelector('[data-db-governance] [data-mode="' + name + '"]').click(),
                endpoint
              );
              const rows = '[data-db-governance-table="' + endpoint + '"] tbody tr';
              await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, {}, rows);
              assert.equal(await page.$eval(rows, x => x.closest("table").dataset.appInfiniteRemote), "1");
              await page.$eval(rows + ":last-child", x => x.scrollIntoView({ block: "end" }));
              for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1000 });
              await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, {}, rows);
              assert.ok(urls.some(url => url.includes("/" + endpoint + "?") && url.includes("cursor=10")));
              assert.equal(await page.$eval("[data-db-governance]", x => !!x.querySelector("img")), false);
            }
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + "/" + theme + "/" + width
            );
            if (lang === "en" && theme === "dark" && width === 320) {
              let fail = true;
              await page.setRequestInterception(true);
              page.on("request", req => {
                if (fail && req.url().includes("/governance/approvals?")) {
                  fail = false;
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture retry" })
                  });
                } else void req.continue();
              });
              await page.evaluate(() => document.querySelector('[data-db-governance] [data-mode="approvals"]').click());
              await page.waitForSelector("[data-db-governance] [data-app-infinite-status] button:not(.d-none)");
              await page.$eval("[data-db-governance] [data-app-infinite-status] button", x => x.click());
              await page.waitForFunction(
                () => document.querySelectorAll('[data-db-governance-table="approvals"] tbody tr').length === 10
              );
              await page.evaluate(async () => {
                const original = App.request;
                window.ui3AbortSeen = false;
                window.ui3Release = null;
                App.request = (url, options) => {
                  if (url.includes("/governance/audit?")) {
                    options.signal.addEventListener("abort", () => {
                      window.ui3AbortSeen = true;
                    });
                    return new Promise(resolve => {
                      window.ui3Release = () =>
                        resolve({
                          data: {
                            items: [{ action: "STALE_UI3", createdAt: new Date().toISOString() }],
                            nextCursor: null
                          }
                        });
                    });
                  }
                  return original(url, options);
                };
                document.querySelector('[data-db-governance] [data-mode="audit"]').click();
              });
              await page.waitForFunction(() => typeof window.ui3Release === "function");
              await page.evaluate(() => {
                document.querySelector('[data-db-governance] [data-mode="backup"]').click();
                window.ui3Release();
              });
              assert.equal(await page.evaluate(() => window.ui3AbortSeen), true);
              assert.equal(await page.$eval("[data-db-governance]", x => x.textContent.includes("STALE_UI3")), false);
            }
            await page.close();
            console.log("PASS governance matrix", lang, theme, width);
          }
      const denied = await fetch(
        origin +
          "/api/admin/core/database-explorer/governance/approvals?" +
          new URLSearchParams({ database, collection, limit: 10 }),
        { headers: { Cookie: "auth_token=" + ordinarySession.token } }
      );
      assert.equal(denied.status, 403);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
    }
  }
);
