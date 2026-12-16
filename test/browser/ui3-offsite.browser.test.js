"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const offsite = require("../../services/backupOffsite");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const { httpClient, until } = require("../helpers/core-client");

test(
  "UI3 Offsite provider pages/actions, lifecycle and grant matrix",
  {
    skip: !process.env.UI3_OFFSITE_MONGO_URI && "requires disposable UI3_OFFSITE_MONGO_URI",
    timeout: 240000
  },
  async t => {
    assert.match(process.env.UI3_OFFSITE_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37119\/app_ci$/);
    await mongoose.connect(process.env.UI3_OFFSITE_MONGO_URI, { dbName: "app_ci_ui3_offsite34" });
    let browser,
      server,
      s3,
      imports = 0,
      verifies = 0,
      releaseVerify;
    const originalAppUrl = process.env.APP_URL;
    const records = Array.from({ length: 27 }, (_, i) => ({
      id: "2034-01-" + String(i + 1).padStart(2, "0") + "T00-00-00-000Z",
      at: new Date(Date.UTC(2034, 0, i + 1))
    }));
    const requests = [];
    let holdProvider = false,
      providerHeld = false,
      providerClosed = false;
    const xml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    t.mock.method(offsite, "importBackup", async () => {
      imports++;
      return { restorable: true };
    });
    t.mock.method(offsite, "verify", async () => {
      verifies++;
      return new Promise(resolve => {
        releaseVerify = () => resolve({ verified: true });
      });
    });
    t.mock.method(services.disasterRecovery, "status", async () => ({
      targets: {},
      local: {},
      offsite: {},
      operations: { blockers: [] }
    }));
    try {
      await mongoose.connection.dropDatabase();
      s3 = http
        .createServer((req, res) => {
          const url = new URL(req.url, "http://127.0.0.1");
          requests.push({
            method: req.method,
            token: url.searchParams.get("continuation-token"),
            max: url.searchParams.get("max-keys")
          });
          if (holdProvider && req.method === "GET") {
            providerHeld = true;
            res.once("close", () => {
              providerClosed = true;
            });
            return;
          }
          if (req.method === "HEAD") {
            const key = decodeURIComponent(url.pathname);
            if (key === "/fixture" || key === "/fixture/") return res.writeHead(200).end();
            const item = records.find(row => key === "/fixture/ui3/" + row.id + ".qit.enc");
            if (!item) return res.writeHead(404).end();
            res
              .writeHead(200, {
                "Content-Length": 17,
                ETag: '"fixture"',
                "Last-Modified": item.at.toUTCString()
              })
              .end();
            return;
          }
          if (req.method === "DELETE") {
            const id = decodeURIComponent(url.pathname.split("/").at(-1)).replace(/\.qit\.enc$/, "");
            const index = records.findIndex(item => item.id === id);
            if (index >= 0) records.splice(index, 1);
            res.writeHead(204).end();
            return;
          }
          const token = url.searchParams.get("continuation-token");
          const start = token ? Number(token.slice(7)) : 0;
          const max = Number(url.searchParams.get("max-keys") || 1000);
          const items = records.slice(start, start + max);
          const next = start + max < records.length ? "opaque:" + (start + max) : "";
          const body =
            '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>fixture</Name><Prefix>ui3/</Prefix><IsTruncated>' +
            Boolean(next) +
            "</IsTruncated>" +
            (next ? "<NextContinuationToken>" + xml(next) + "</NextContinuationToken>" : "") +
            items
              .map(
                item =>
                  "<Contents><Key>ui3/" +
                  item.id +
                  ".qit.enc</Key><Size>17</Size><ETag>&quot;fixture&quot;</ETag><LastModified>" +
                  item.at.toISOString() +
                  "</LastModified></Contents>"
              )
              .join("") +
            "</ListBucketResult>";
          res.writeHead(200, { "Content-Type": "application/xml" }).end(body);
        })
        .listen(0, "127.0.0.1");
      await new Promise(resolve => s3.once("listening", resolve));
      const makeUser = (name, role, grants = []) =>
        User.create({
          name,
          username: name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role,
          permissions: { admin: grants },
          settings: { loginAlerts: false }
        });
      const admin = await makeUser("ui3_offsite_admin", "admin");
      const reader = await makeUser("ui3_offsite_reader", "user", ["backups.read"]);
      const outsider = await makeUser("ui3_offsite_none", "user");
      await Config.create(
        Object.entries({
          setup_completed: true,
          analytics_enabled: false,
          single_login_session: false,
          backup_s3_endpoint: "http://127.0.0.1:" + s3.address().port,
          backup_s3_bucket: "fixture",
          backup_s3_prefix: "ui3/",
          backup_s3_region: "us-east-1",
          backup_s3_access_key: "fixture-access",
          backup_s3_secret_key: "fixture-secret"
        }).map(([key, value]) => ({ key, value, type: typeof value }))
      );
      await Config.create({
        key: "table_presentation",
        value: { tables: { "admin.offsite-backups": { batchSize: 10 } } },
        type: "object"
      });
      await services.config.load();
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
      services.realtime.init(server);
      const auth = await services.auth.createSession(admin, { get: () => "UI3 offsite", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const rows = "[data-offsite-item]";
      const action = async (page, key, selector = "#offsite-enabled") =>
        page.evaluate(
          (key, selector) => {
            const form = document.querySelector(selector).closest("form");
            const entry = [...form.querySelectorAll(".dropdown-item")].find(el => el.textContent === App.t(key));
            if (!entry) throw new Error("Missing action " + key);
            entry.click();
          },
          key,
          selector
        );
      const rowAction = async (page, key) =>
        page.evaluate(key => {
          const entry = [...document.querySelector("[data-offsite-item]").querySelectorAll(".dropdown-item")].find(
            el => el.textContent === App.t(key)
          );
          if (!entry) throw new Error("Missing row action " + key);
          entry.click();
        }, key);
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
      };
      const open = async page => {
        await page.waitForSelector("#offsite-enabled");
        await page.$eval("#offsite-enabled", el => {
          el.closest("details").open = true;
        });
        await action(page, "frontend.admin_operations.list_remote_backups");
      };
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 844 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, auth.token)), { name: "lang", value: lang, url: base });
            const retry = lang === "en" && theme === "dark" && width === 320;
            if (retry) {
              let failed = false;
              await page.setRequestInterception(true);
              page.on("request", req => {
                if (!failed && req.url().includes("/offsite/list?")) {
                  failed = true;
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture offsite retry" })
                  });
                } else void req.continue();
              });
            }
            await page.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
            await open(page);
            if (retry) {
              await page.waitForFunction(() =>
                document
                  .querySelector("[data-offsite-items]")
                  ?.closest(".mt-4")
                  .querySelector("[data-app-infinite-status] button:not(.d-none)")
              );
              await page.$eval("[data-offsite-items]", el =>
                el.closest(".mt-4").querySelector("[data-app-infinite-status] button").click()
              );
            }
            await page.waitForFunction(() => document.querySelectorAll("[data-offsite-item]").length === 10);
            assert.equal(
              await page.$eval("[data-offsite-items]", el => el.closest("table").dataset.appInfiniteRemote),
              "1"
            );
            await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
            for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1400 });
            await page.waitForFunction(() => document.querySelectorAll("[data-offsite-item]").length > 10);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + theme + width
            );
            assert.equal(await page.$eval("[data-offsite-items]", el => el.textContent.includes("frontend.")), false);
            await page.screenshot({
              path: "/tmp/ui3-offsite34-" + lang + "-" + theme + "-" + width + ".png",
              fullPage: true
            });
            if (retry) {
              await page.evaluate(() => {
                window.offsiteOriginal = App.request;
                window.offsitePending = [];
                App.request = (url, options = {}) =>
                  url.includes("/offsite/list?")
                    ? new Promise(resolve => offsitePending.push({ resolve, signal: options.signal }))
                    : offsiteOriginal(url, options);
              });
              await action(page, "frontend.admin_operations.list_remote_backups");
              await page.waitForFunction(() => offsitePending.length === 1);
              await action(page, "frontend.admin_operations.list_remote_backups");
              await page.waitForFunction(() => offsitePending.length === 2);
              assert.equal(await page.evaluate(() => offsitePending[0].signal.aborted), true);
              await leave(page);
              assert.equal(await page.evaluate(() => offsitePending.every(item => item.signal.aborted)), true);
              await page.evaluate(() => {
                for (const item of offsitePending)
                  item.resolve({ data: { items: [{ id: "STALE_ROW" }], nextCursor: null } });
                App.request = offsiteOriginal;
              });
              assert.equal(await page.evaluate(() => document.body.textContent.includes("STALE_ROW")), false);
            }
            await context.close();
            t.diagnostic(lang + "/" + theme + "/" + width + " PASS");
          }

      // Closing a real API request aborts the real AWS SDK loopback read.
      const adminClient = await httpClient(base, auth.token);
      const legacy = await adminClient.request("/api/admin/backups/offsite/list");
      assert.equal(legacy.payload.data.length, 27);
      assert.equal(legacy.payload.data[0].id, records.at(-1).id);
      assert.equal((await adminClient.request("/api/admin/backups/offsite/list?cursor=!!")).status, 400);
      holdProvider = true;
      const controller = new AbortController();
      const pending = fetch(base + "/api/admin/backups/offsite/list?limit=10", {
        signal: controller.signal,
        headers: {
          cookie: Object.entries(adminClient.jar)
            .map(([key, value]) => key + "=" + value)
            .join("; ")
        }
      });
      await until(() => providerHeld);
      controller.abort();
      await assert.rejects(() => pending, { name: "AbortError" });
      await until(() => providerClosed);
      holdProvider = false;
      assert.ok(
        requests.some(req => req.max === "10" && req.token),
        "actual S3 provider token and MaxKeys"
      );
      require("../../middleware/rateLimit").reset();
      const page = await browser.newPage();
      await page.setCookie(...(await sessionCookies(base, auth.token)));
      await page.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
      await open(page);
      await page.waitForSelector(rows);
      await page.evaluate(() => {
        App.confirm = async () => false;
      });
      await rowAction(page, "frontend.admin_operations.import_into_local_backups");
      assert.equal(imports, 0);
      await page.evaluate(() => {
        App.confirm = async () => true;
      });
      await rowAction(page, "frontend.admin_operations.import_into_local_backups");
      await until(() => imports === 1);
      await page.waitForNetworkIdle({ idleTime: 200 });
      await rowAction(page, "frontend.admin_operations.verify_remote_restore");
      await until(() => !!releaseVerify);
      await rowAction(page, "frontend.admin_operations.verify_remote_restore");
      assert.equal(verifies, 1, "one row write at a time");
      releaseVerify();
      await page.waitForNetworkIdle({ idleTime: 200 });
      const oldCount = records.length;
      await rowAction(page, "frontend.admin_operations.delete_remote_backup");
      await until(() => records.length === oldCount - 1);
      await page.waitForNetworkIdle({ idleTime: 200 });
      // Saving the destination invalidates the visible inventory and its cursor.
      await page.$eval("#offsite-enabled", el => el.closest("form").requestSubmit());
      await page.waitForFunction(() => !document.querySelector("[data-offsite-items]"));
      await action(page, "frontend.admin_operations.test_connection");
      await page.waitForNetworkIdle({ idleTime: 200 });
      await open(page);
      await page.waitForSelector(rows);
      await page.$eval("#offsite-retentionCount", el => {
        el.value = "2";
      });
      const provider = require("../../services/backupR2Trash");
      globalThis.configs = Object.freeze({
        ...globalThis.configs,
        backup_offsite_enabled: true,
        backup_offsite_last_verification: {
          checkedAt: "2034-01-28T00:00:00Z",
          evidenceVersion: 2,
          recoveryDigest: "a".repeat(64),
          success: true,
          source: "offsite",
          scope: "isolated-data-files-credentials",
          recoveryReady: true,
          id: records.at(-1).id,
          remoteEvidence: {
            scope: provider.scope(offsite.settings()),
            identity: provider.identity({ ContentLength: 17, ETag: '"fixture"' })
          }
        }
      });
      await action(page, "frontend.admin_operations.prune_remote_retention");
      await until(() => records.length === 2);
      await page.waitForFunction(() => document.querySelectorAll("[data-offsite-item]").length === 2);
      await page.close();
      for (const user of [reader, outsider]) {
        require("../../middleware/rateLimit").reset();
        const session = await services.auth.createSession(user, { get: () => "UI3 offsite ACL", ip: "127.0.0.1" });
        const client = await httpClient(base, session.token),
          statuses = [];
        for (const [url, method] of [
          ["/api/admin/backups/offsite/list?limit=10", "GET"],
          ["/api/admin/backups/offsite/settings", "PUT"],
          ["/api/admin/backups/offsite/test", "POST"],
          ["/api/admin/backups/offsite/" + records[0].id + "/verify", "POST"],
          ["/api/admin/backups/offsite/" + records[0].id + "/import", "POST"],
          ["/api/admin/backups/offsite/" + records[0].id, "DELETE"],
          ["/api/admin/backups/offsite/prune", "POST"]
        ])
          statuses.push((await client.request(url, method, method === "GET" ? undefined : {})).status);
        assert.deepEqual(
          statuses,
          user === reader ? [200, 403, 403, 403, 403, 403, 403] : [403, 403, 403, 403, 403, 403, 403]
        );
        if (user === reader) {
          const page = await browser.newPage();
          await page.setCookie(...(await sessionCookies(base, session.token)));
          await page.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
          await open(page);
          await page.waitForSelector(rows);
          assert.equal(await page.$$eval("[data-offsite-item] .dropdown-item", els => els.length), 0);
          assert.equal(await page.$$eval('[id^="offsite-"]', els => els.every(el => el.disabled)), true);
          await page.close();
        }
      }

      const overview = async () => (await adminClient.request("/api/admin/backups/overview")).payload.data;
      assert.equal((await overview()).offsite.id, records.at(-1).id);
      records.splice(0);
      assert.equal((await overview()).offsite, null, "a missing object invalidates its earlier verification");
      const emptyPage = await browser.newPage();
      await emptyPage.setCookie(...(await sessionCookies(base, auth.token)));
      await emptyPage.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
      await open(emptyPage);
      await emptyPage.waitForFunction(() => {
        const footer = document.querySelector('[data-table-id="admin.offsite-backups"]');
        return (
          footer?.querySelector("[role=status]")?.textContent.includes("0") &&
          !document.querySelector("[data-offsite-item]")
        );
      });
      assert.equal(await emptyPage.$$eval("[data-offsite-item]", els => els.length), 0);
      await emptyPage.close();
      assert.deepEqual(errors, []);
    } finally {
      releaseVerify?.();
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      if (s3?.listening) await new Promise(resolve => s3.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      if (originalAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = originalAppUrl;
    }
  }
);
