"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const CronJob = require("../../models/CronJob");
const CronRun = require("../../models/CronRun");
const services = require("../../services");
const cronHttp = require("../../services/cronHttp");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const { httpClient } = require("../helpers/core-client");

test(
  "UI3 Cron server pages, nested history, preview lifecycle and ACL matrix",
  {
    skip: !process.env.UI3_CRON_MONGO_URI && "requires disposable UI3_CRON_MONGO_URI",
    timeout: 240000
  },
  async t => {
    assert.match(process.env.UI3_CRON_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37099\/app_ci$/);
    await mongoose.connect(process.env.UI3_CRON_MONGO_URI, { dbName: "app_ci_ui3_cron32" });
    const previousAppUrl = process.env.APP_URL;
    let server, browser;
    t.mock.method(cronHttp, "runHttp", async () => ({ statusCode: 200, response: "<b>FIXTURE_RESPONSE</b>" }));
    try {
      await mongoose.connection.dropDatabase();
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
      const admin = await makeUser("ui3_cron_admin", "admin");
      const reader = await makeUser("ui3_cron_reader", "user", ["cron.read"]);
      const outsider = await makeUser("ui3_cron_none", "user");
      const jobs = await CronJob.create(
        Array.from({ length: 27 }, (_, i) => ({
          name: "Job " + String(i).padStart(2, "0") + (i === 0 ? " <img src=x onerror=alert(1)>" : ""),
          task: "http",
          enabled: i === 24,
          lastStatus: i === 25 ? "failed" : i === 26 ? "running" : "idle",
          schedule: { type: "interval", intervalSeconds: 60 },
          request: { url: "https://example.com/fixture", method: "GET", saveResponse: true }
        }))
      );
      await CronRun.create(
        jobs.slice(0, 2).flatMap(job =>
          Array.from({ length: 27 }, (_, i) => ({
            job: job._id,
            jobName: job.name,
            task: "http",
            status: i === 26 ? "interrupted" : "success",
            trigger: i === 26 ? "manual" : "scheduled",
            httpStatus: 200,
            message: "Run " + i,
            response: "<img src=x onerror=alert(2)>",
            startedAt: new Date(Date.now() - i * 1000),
            finishedAt: new Date(Date.now() - i * 1000),
            createdAt: new Date(Date.now() - i * 1000)
          }))
        )
      );
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "table_presentation", value: { global: { mode: "scroll", batchSize: 10 } }, type: "object" }
      ]);
      await services.config.load();
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      const session = await services.auth.createSession(admin, { get: () => "UI3 Cron", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const rows = "[data-cron-job]";
      const runs = "[data-cron-run]";
      const action = async (page, id, key) =>
        page.evaluate(
          (id, key) => {
            const row = document.querySelector('[data-cron-job="' + id + '"]');
            const entry = [...row.querySelectorAll(".dropdown-item")].find(el => el.textContent === App.t(key));
            if (!entry) throw new Error("Missing action " + key);
            entry.click();
          },
          String(id),
          key
        );
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
      };
      const scrollPage = async (page, selector) => {
        await page.$eval(selector + ":last-child", el => el.scrollIntoView({ block: "end" }));
        for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1400 });
        await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, {}, selector);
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
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            const urls = [];
            page.on("request", req => {
              if (req.url().includes("/api/admin/cron")) urls.push(req.url());
            });
            const retry = lang === "en" && theme === "dark" && width === 320;
            if (retry) {
              const failed = new Set();
              await page.setRequestInterception(true);
              page.on("request", req => {
                const url = new URL(req.url());
                if (
                  /\/api\/admin\/cron(?:\/[^/]+\/runs)?$/.test(url.pathname) &&
                  req.method() === "GET" &&
                  !failed.has(url.pathname)
                ) {
                  failed.add(url.pathname);
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture retry" })
                  });
                } else void req.continue();
              });
            }
            await page.goto(base + "/admin?tab=cron", { waitUntil: "networkidle0" });
            if (retry)
              await page.$eval("[data-cron-jobs]", el =>
                el.closest(".card-body").querySelector("[data-app-infinite-status] button").click()
              );
            await page.waitForSelector(rows);
            await page.waitForFunction(() => document.querySelectorAll("[data-cron-job]").length === 10);
            assert.equal(
              await page.$eval("[data-cron-jobs]", el => el.closest("table").dataset.appInfiniteRemote),
              "1"
            );
            assert.equal(await page.$eval(rows, el => el.querySelectorAll("img").length), 0, "job name is text");
            assert.equal(await page.$eval("[data-cron-console]", el => el.innerText.includes("cron_upgrade.")), false);
            if (width <= 390) {
              await page.$eval(".cron-filter-toggle", el => el.scrollIntoView({ block: "center" }));
              await page.click(".cron-filter-toggle");
              assert.equal(await page.$eval("[data-cron-reset]", el => el.getClientRects().length > 0), true);
              await page.$eval(".cron-filter-toggle", el => el.scrollIntoView({ block: "center" }));
              await page.click(".cron-filter-toggle");
            }
            await scrollPage(page, rows);
            await action(page, jobs[0]._id, "frontend.admin.history");
            const history = '[data-cron-runs="' + jobs[0]._id + '"]';
            if (retry) {
              await page.waitForFunction(
                sel =>
                  document
                    .querySelector(sel)
                    ?.closest(".card-body")
                    .querySelector("[data-app-infinite-status] button:not(.d-none)"),
                {},
                history
              );
              await page.$eval(history, el =>
                el.closest(".card-body").querySelector("[data-app-infinite-status] button").click()
              );
            }
            await page.waitForFunction(
              sel => document.querySelector(sel)?.querySelectorAll("[data-cron-run]").length === 10,
              {},
              history
            );
            await scrollPage(page, history + " " + runs);
            assert.equal(await page.$eval(history, el => el.querySelectorAll("img").length), 0, "response is text");
            assert.ok(urls.some(url => /\/cron\?/.test(url) && url.includes("cursor=")));
            assert.ok(urls.some(url => url.includes("/runs?") && url.includes("cursor=")));
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + theme + width
            );
            await page.click("[data-cron-create]");
            await page.$eval("[data-cron-preview]", el => el.click());
            await page.waitForFunction(() => document.querySelector("[data-cron-preview-items] .badge"));
            // Refresh preserves an edited form while destroying nested paging owners.
            await page.$eval("[data-cron-form] input", el => {
              el.value = "unsaved draft";
            });
            await page.$eval("[data-cron-refresh]", el => el.click());
            await page.waitForFunction(
              () => !document.querySelector("[data-cron-history]") && document.querySelector("[data-cron-job]")
            );
            assert.equal(await page.$eval("[data-cron-form] input", el => el.value), "unsaved draft");
            assert.equal(await page.$$eval("[data-app-infinite-sentinel]", els => els.length), 1);
            await page.screenshot({
              path: "/tmp/ui3-cron32-" + lang + "-" + theme + "-" + width + ".png",
              fullPage: true
            });
            if (retry) {
              // Close pending nested history: its signal aborts and a late page cannot append.
              await page.evaluate(() => {
                window.cronOriginal = App.request;
                App.request = (url, options) =>
                  url.includes("/runs?")
                    ? new Promise(resolve => {
                        window.cronHistoryRead = { resolve, signal: options.signal };
                      })
                    : cronOriginal(url, options);
              });
              await action(page, jobs[0]._id, "frontend.admin.history");
              await page.waitForFunction(() => window.cronHistoryRead);
              assert.equal(
                await page.$$eval("[data-cron-history] [data-app-infinite-status]:not(.d-none)", els => els.length),
                1
              );
              await action(page, jobs[0]._id, "frontend.admin.history");
              assert.equal(await page.evaluate(() => cronHistoryRead.signal.aborted), true);
              await page.evaluate(() => {
                cronHistoryRead.resolve({ data: { items: [], nextCursor: null } });
                App.request = cronOriginal;
              });
              assert.equal(await page.$$eval("[data-cron-history]", els => els.length), 0);
              await page.evaluate(() => {
                window.cronOriginal = App.request;
                window.cronToasts = [];
                window.cronToast = App.toast;
                App.toast = (message, error) => cronToasts.push({ message, error });
                App.request = (url, options) =>
                  url.endsWith("/cron/preview")
                    ? Promise.reject(new Error("Fixture preview retry"))
                    : cronOriginal(url, options);
                document.querySelector("[data-cron-preview]").click();
              });
              await page.waitForFunction(() =>
                cronToasts.some(item => item.error && item.message === "Fixture preview retry")
              );
              await page.evaluate(() => {
                App.request = cronOriginal;
                App.toast = cronToast;
              });
              // Delay preview responses even after abort to prove the generation/signal guard.
              await page.evaluate(() => {
                window.cronOriginal = App.request;
                window.cronPending = [];
                App.request = (url, options) =>
                  url.endsWith("/cron/preview")
                    ? new Promise(resolve => cronPending.push({ resolve, signal: options.signal }))
                    : cronOriginal(url, options);
                document.querySelector("[data-cron-preview]").click();
                document.querySelector("[data-cron-preview]").click();
              });
              assert.equal(await page.evaluate(() => cronPending[0].signal.aborted), true);
              await page.evaluate(() => cronPending[1].resolve({ data: { times: ["2031-01-01T00:00:00Z"] } }));
              await page.waitForFunction(() =>
                document.querySelector("[data-cron-preview-items]").textContent.includes("2031")
              );
              await page.evaluate(() => cronPending[0].resolve({ data: { times: ["2030-01-01T00:00:00Z"] } }));
              assert.equal(await page.$eval("[data-cron-preview-items]", el => el.textContent.includes("2030")), false);
              await page.evaluate(() => document.querySelector("[data-cron-preview]").click());
              await leave(page);
              assert.equal(await page.evaluate(() => cronPending[2].signal.aborted), true);
              await page.evaluate(() => {
                cronPending[2].resolve({ data: { times: ["2032-01-01T00:00:00Z"] } });
                App.request = cronOriginal;
              });
              assert.equal(await page.$$eval("[data-cron-jobs]", els => els.length), 0);
              // Reenter with the initial jobs request held, then leave.
              await page.evaluate(() => {
                App.request = (url, options = {}) =>
                  url.startsWith("/api/admin/cron?")
                    ? new Promise(resolve => {
                        window.cronRead = { resolve, signal: options.signal };
                      })
                    : cronOriginal(url, options);
                document.querySelector('[data-admin-tab="system"]').click();
              });
              await page.waitForSelector('[data-admin-subtab="cron"]');
              await page.evaluate(() => document.querySelector('[data-admin-subtab="cron"]').click());
              await page.waitForFunction(() => window.cronRead);
              await leave(page);
              assert.equal(await page.evaluate(() => cronRead.signal.aborted), true);
              await page.evaluate(() => {
                cronRead.resolve({ data: { items: [], nextCursor: null } });
                App.request = cronOriginal;
              });
            }
            await context.close();
            t.diagnostic(lang + "/" + theme + "/" + width + " PASS");
          }

      // Numbered mode jumps directly while nested history retains independent table state.
      await Config.updateOne(
        { key: "table_presentation" },
        {
          $set: {
            value: {
              global: { mode: "page", pageSize: 10 },
              tables: { "admin.cron": { preset: "subtable" } }
            }
          }
        }
      );
      require("../../middleware/rateLimit").reset();
      const numberedPage = await browser.newPage();
      try {
        await numberedPage.setCookie(...(await sessionCookies(base, session.token)));
        const reads = [];
        numberedPage.on("request", req => {
          if (req.method() === "GET" && /\/api\/admin\/cron(?:\/[^/]+\/runs)?\?/.test(req.url()))
            reads.push(new URL(req.url()).searchParams);
        });
        await numberedPage.goto(base + "/admin?tab=cron", { waitUntil: "networkidle0" });
        await numberedPage.waitForFunction(() => document.querySelectorAll("[data-cron-job]").length === 10);
        assert.deepEqual(
          reads.map(query => query.get("page")),
          ["1"]
        );
        await numberedPage.click('[data-table-id="admin.cron"] [data-table-page="last"]');
        await numberedPage.waitForFunction(() => document.querySelectorAll("[data-cron-job]").length === 7);
        assert.deepEqual(
          reads.map(query => query.get("page")),
          ["1", "3"]
        );
        await numberedPage.click('[data-table-id="admin.cron"] [data-table-page="first"]');
        await numberedPage.waitForFunction(() => document.querySelectorAll("[data-cron-job]").length === 10);
        const expand = '[data-cron-expand="' + jobs[0]._id + '"]';
        await numberedPage.click(expand);
        assert.equal(await numberedPage.$eval(expand, el => el.getAttribute("aria-expanded")), "true");
        await numberedPage.waitForFunction(() => document.querySelectorAll("[data-cron-run]").length === 10);
        await numberedPage.click('[data-table-id="admin.cron-runs"] [data-table-page="last"]');
        await numberedPage.waitForFunction(() => document.querySelectorAll("[data-cron-run]").length === 7);
        assert.deepEqual(
          reads.map(query => query.get("page")),
          ["1", "3", "1", "1", "3"]
        );
        await numberedPage.select('[data-cron-filter^="trigger-"]', "manual");
        await numberedPage.waitForFunction(() => document.querySelectorAll("[data-cron-run]").length === 1);
        assert.ok(await numberedPage.$eval("[data-cron-run]", el => el.textContent.includes("Run 26")));
        await numberedPage.select('[data-cron-filter^="result-"]', "success");
        await numberedPage.waitForFunction(() => document.querySelectorAll("[data-cron-run]").length === 0);
        await numberedPage.click(expand);
        assert.equal(await numberedPage.$eval(expand, el => el.getAttribute("aria-expanded")), "false");
        assert.equal(await numberedPage.$$eval("[data-cron-history]", rows => rows.length), 0);
        assert.deepEqual(
          await numberedPage.$$eval("[data-cron-metric] strong", nodes => nodes.map(el => el.textContent)),
          ["27", "1", "1", "1"]
        );
        for (const [key, i] of [
          ["failed", 25],
          ["enabled", 24],
          ["running", 26]
        ]) {
          await numberedPage.click('[data-cron-metric="' + key + '"]');
          await numberedPage.waitForFunction(
            id =>
              document.querySelectorAll("[data-cron-job]").length === 1 &&
              document.querySelector("[data-cron-job]").dataset.cronJob === id,
            {},
            String(jobs[i]._id)
          );
          assert.equal(await numberedPage.$eval('[data-cron-metric="total"] strong', el => el.textContent), "27");
        }
        await numberedPage.click("[data-cron-reset]");
        await numberedPage.waitForFunction(() => document.querySelectorAll("[data-cron-job]").length === 10);
        await numberedPage.click("[data-cron-create]");
        await numberedPage.select('[data-cron-form] select:has(option[value="weekly"])', "weekly");
        await numberedPage.select('[data-cron-form] select:has(option[value="Asia/Tokyo"])', "Asia/Tokyo");
        const weekly = "[data-cron-form] .btn-outline input[type=checkbox]";
        await numberedPage.$$eval(weekly, inputs => {
          inputs[1].click();
          inputs[6].click();
        });
        await numberedPage.waitForFunction(() => {
          const times = [...document.querySelectorAll("[data-cron-preview-items] .badge")];
          return (
            times.length === 5 &&
            times.every(el => el.textContent.includes("03:00:00") && el.textContent.includes("Asia/Tokyo"))
          );
        });
        const preview = await numberedPage.$eval("[data-cron-preview-items] .badge", el => el.textContent);
        const [day, month, year] = preview
          .match(/\d{2}\/\d{2}\/\d{4}/)[0]
          .split("/")
          .map(Number);
        assert.equal(new Date(Date.UTC(year, month - 1, day)).getUTCDay(), 6);
      } finally {
        await numberedPage.close();
      }

      // Real mutations use existing handlers; no scheduler or external HTTP network.
      require("../../middleware/rateLimit").reset();
      const page = await browser.newPage();
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=cron", { waitUntil: "networkidle0" });
      await action(page, jobs[0]._id, "admin.run");
      await page.waitForFunction(() => document.querySelector("[data-cron-job]")?.textContent.includes("200"));
      assert.equal((await CronJob.findById(jobs[0]._id)).lastStatus, "success");
      await action(page, jobs[0]._id, "admin.edit");
      await page.$eval("[data-cron-form] input", el => {
        el.value = "Job 00 edited";
      });
      await page.$eval("[data-cron-form] form", el => el.requestSubmit());
      await page.waitForFunction(() =>
        document.querySelector("[data-cron-job]")?.textContent.includes("Job 00 edited")
      );
      assert.equal((await CronJob.findById(jobs[0]._id)).name, "Job 00 edited");
      await action(page, jobs[0]._id, "frontend.admin.history");
      await page.waitForSelector('[data-cron-runs="' + jobs[0]._id + '"]');
      const historyBeforeArchive = await CronRun.countDocuments({ job: jobs[0]._id });
      await page.evaluate(() => {
        App.confirm = async () => false;
      });
      await action(page, jobs[0]._id, "cron_upgrade.archive");
      assert.ok(await CronJob.exists({ _id: jobs[0]._id }));
      await page.evaluate(() => {
        App.confirm = async () => true;
      });
      await action(page, jobs[0]._id, "cron_upgrade.archive");
      await page.waitForFunction(
        id => !document.querySelector('[data-cron-job="' + id + '"]'),
        {},
        String(jobs[0]._id)
      );
      assert.equal(await CronRun.countDocuments({ job: jobs[0]._id }), historyBeforeArchive);
      await page.waitForSelector("[data-cron-job]");
      assert.equal(await page.$eval('[data-cron-metric="total"] strong', el => el.textContent), "26");
      assert.equal(await page.$$eval("[data-cron-history]", els => els.length), 0);
      await page.close();
      for (const user of [reader, outsider]) {
        require("../../middleware/rateLimit").reset();
        const auth = await services.auth.createSession(user, { get: () => "UI3 Cron ACL", ip: "127.0.0.1" });
        const client = await httpClient(base, auth.token);
        const paths = [
          ["/api/admin/table-presentation?table=admin.cron", "GET"],
          ["/api/admin/table-presentation?table=admin.credentials", "GET"],
          ["/api/admin/cron?limit=10", "GET"],
          ["/api/admin/cron/" + jobs[1]._id + "/runs?paged=1&limit=10", "GET"],
          ["/api/admin/cron/preview", "POST"],
          ["/api/admin/cron", "POST"],
          ["/api/admin/cron/" + jobs[1]._id, "PATCH"],
          ["/api/admin/cron/" + jobs[1]._id + "/run", "POST"],
          ["/api/admin/cron/" + jobs[1]._id, "DELETE"]
        ];
        const statuses = [];
        for (const [url, method] of paths)
          statuses.push(
            (
              await client.request(
                url,
                method,
                method === "GET"
                  ? undefined
                  : url.endsWith("/preview")
                    ? { schedule: { type: "daily", time: "03:00" } }
                    : {}
              )
            ).status
          );
        assert.deepEqual(
          statuses,
          user === reader ? [200, 403, 200, 200, 200, 403, 403, 403, 403] : Array(paths.length).fill(403)
        );
        if (user === reader) {
          const page = await browser.newPage();
          await page.setViewport({ width: 320, height: 844 });
          await page.setCookie(...(await sessionCookies(base, auth.token)));
          await page.goto(base + "/admin?tab=cron", { waitUntil: "networkidle0" });
          await page.waitForSelector("[data-cron-job]");
          assert.equal(await page.$eval("[data-cron-form]", el => getComputedStyle(el).display), "none");
          assert.equal(
            await page.$$eval("[data-cron-job] .dropdown-item", els =>
              els.every(el => [App.t("frontend.admin.history"), App.t("cron_upgrade.preview")].includes(el.textContent))
            ),
            true
          );
          await action(page, jobs[1]._id, "frontend.admin.history");
          await page.waitForSelector("[data-cron-run]");
          await page.close();
        }
      }
      assert.deepEqual(errors, []);
    } catch (error) {
      if (browser)
        for (const page of await browser.pages())
          console.error(
            "BROWSER_DIAGNOSTIC",
            await page
              .evaluate(() => ({ url: location.href, body: document.body.innerText.slice(0, 3000) }))
              .catch(() => ({}))
          );
      throw error;
    } finally {
      if (previousAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousAppUrl;
      await browser?.close();
      await services.cron.stop({ timeoutMs: 1000 });
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
