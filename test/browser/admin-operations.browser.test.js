"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const createApp = require("../../app");
const services = require("../../services");
const ops = require("../../services/adminOperations");
const { sessionCookies } = require("../helpers/core-client");
const uri = process.env.AD_OPERATIONS_BROWSER_MONGO_URI;

test(
  "AD operations: real navigation, socket lifecycle and isolated storage across vi/en, themes and widths",
  { skip: !uri, timeout: 480000 },
  async () => {
    assert.equal(uri, "mongodb://127.0.0.1:27017/app_ci_admin_operations_browser_20261101");
    await mongoose.connect(uri, { monitorCommands: true });
    await mongoose.connection.dropDatabase();
    let server, browser, currentPage;
    const errors = [],
      proof = [],
      marker = "ad_browser_" + crypto.randomBytes(5).toString("hex");
    try {
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        {
          key: "table_presentation",
          type: "object",
          value: { tables: { "admin.browser-indexed-db": { mode: "page", pageSize: 10 } } }
        }
      ]);
      const admin = await require("../../models/User").create({
        name: "Operations Browser",
        username: marker,
        email: marker + "@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      await require("../../models/Incident").create([
        { fingerprint: marker + "_active", title: "task_center.reconcile_failed", status: "investigating" },
        { fingerprint: marker + "_resolved", title: "Overview resolved fixture", status: "resolved" }
      ]);
      await require("../../models/CoreJob").create([
        { name: "overview.failed.fixture", status: "failed" },
        { name: "overview.completed.fixture", status: "completed" }
      ]);
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await services.config.set("site_url", base, "string", "", true);
      services.realtime.init(server);
      services.cacheMonitoring.start();
      ops.start();
      require("../../services/databasePerformance").attach();
      const token = (await services.auth.createSession(admin, { get: () => "AD browser", ip: "127.0.0.1" })).token;
      const cookies = await sessionCookies(base, token);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
      });
      const clickText = (page, selector, key) =>
        page.evaluate(
          (selector, key) => {
            const text = App.t("admin_ops." + key);
            const el = [...document.querySelectorAll(selector)].find(el => el.textContent.trim() === text);
            if (!el) throw new Error("Missing control: " + key);
            el.click();
          },
          selector,
          key
        );
      const open = async (page, url, selector) => {
        await page.goto(base + url, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(selector, { timeout: 30000 });
      };
      let first = true;
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 768, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            currentPage = page;
            await page.setViewport({ width, height: 900 });
            await context.setCookie(...cookies, { name: "lang", value: lang, url: base });
            page.on("pageerror", error => errors.push({ lang, theme, width, message: error.message }));
            let dashboardReads = 0;
            page.on("request", req => {
              if (new URL(req.url()).pathname === "/api/bff/v1/admin/dashboard") dashboardReads++;
            });
            await open(page, "/admin?lang=" + lang, "[data-operation-kpi=cpu]");
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            const screenshots = process.env.AD_OPERATIONS_SCREENSHOT_DIR;
            if (screenshots) {
              await fs.mkdir(screenshots, { recursive: true });
              await page.screenshot({ path: screenshots + "/overview-" + lang + "-" + theme + "-" + width + ".png" });
            }
            assert.equal(
              await page.$eval('[data-admin-tab="overview"]', el => el.getAttribute("aria-selected")),
              "true"
            );
            assert.equal(await page.$$eval("[data-operation-kpi]", elements => elements.length), 8);
            const dashboard = await page.$eval("[data-operation-overview]", root => ({
              resources: [...root.querySelectorAll("[data-resource]")].map(item => item.dataset.resource),
              releaseCards: root.querySelectorAll(".ops-releases [data-operation-signal]").length,
              priorityCards: root.querySelectorAll(
                ".admin-operation-signals:not(.ops-releases) [data-operation-signal]"
              ).length,
              attentionCount: root.querySelector(".ops-attention h3 .badge").textContent,
              attentionLinks: root.querySelectorAll("[data-operation-attention] a").length,
              untranslated: root.innerText.includes("admin_ops.")
            }));
            assert.deepEqual(dashboard.resources, ["cpu", "disk", "ram"]);
            assert.equal(dashboard.releaseCards, 3);
            assert.equal(dashboard.priorityCards, 3);
            assert.equal(dashboard.attentionCount, String(dashboard.attentionLinks));
            assert.equal(dashboard.untranslated, false);
            assert.equal(await page.$eval("[data-admin-business-summary]", el => el.open), false);
            assert.equal(await page.$eval("[data-admin-root]", el => el.dataset.lang), lang);
            await page.waitForFunction(() =>
              [...document.querySelectorAll("[data-operation-attention] a")].some(
                a => a.textContent === App.t("log_format.task_reconcile_failed")
              )
            );
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
              true,
              "overview must fit viewport"
            );
            if (first) {
              assert.equal(await page.$("[data-operation-chart] .apexcharts-canvas"), null);
              await page.waitForFunction(() => App.socket?.connected);
              const socketId = await page.evaluate(() => App.socket.id);
              const peer = services.realtime.io.sockets.sockets.get(socketId);
              assert.equal(peer.data.scopedAdminFeeds, true);
              assert.equal(peer.data.adminFeed || null, null);
              const section = "[data-operation-section] .card-body";
              assert.equal(await page.$eval(section, el => el.childElementCount), 0);
              await page.$eval(section, el => {
                const details = el.closest("details");
                details.parentElement.closest("details").open = true;
                details.open = true;
              });
              await page.waitForFunction(
                selector => document.querySelector(selector).childElementCount > 0,
                {},
                section
              );
              await page.$eval(section, el => {
                el.closest("details").parentElement.closest("details").open = false;
              });
              const chartToggle = "[data-operation-chart] summary";
              await page.$eval(chartToggle, el => el.scrollIntoView({ block: "center", behavior: "instant" }));
              await page.locator(chartToggle).click();
              await page.waitForSelector("[data-operation-chart] .apexcharts-canvas", { visible: true });
              const count = dashboardReads;
              await new Promise(resolve => setTimeout(resolve, 5600));
              assert.equal(dashboardReads, count, "realtime updates must not poll the BFF");
              await clickText(page, "[data-admin-panel] button", "pause");
              const pausedCount = dashboardReads;
              await new Promise(resolve => setTimeout(resolve, 5300));
              assert.equal(dashboardReads, pausedCount);
              await clickText(page, "[data-admin-panel] button", "resume");
              await page.waitForFunction(() =>
                [...document.querySelectorAll("[data-admin-panel] button")].some(
                  el => el.textContent === App.t("admin_ops.pause")
                )
              );
              const incidentSignal = '[data-operation-signal="incidents"]';
              const jobsSignal = '[data-operation-signal="failedJobs"]';
              await page.waitForFunction(
                (a, b) => [a, b].every(selector => document.querySelector(selector + " strong")?.textContent === "1"),
                {},
                incidentSignal,
                jobsSignal
              );
              await page.locator(incidentSignal).click();
              await page.waitForSelector("[data-incident-id]");
              assert.equal(new URL(page.url()).searchParams.get("status"), "active");
              assert.deepEqual(
                await page.$$eval("[data-incident-id] td:first-child button", rows => rows.map(row => row.textContent)),
                [require("../../locales/" + lang + ".json").log_format.task_reconcile_failed]
              );
              const row = "[data-incident-id] td:first-child button";
              await page.locator(row).click();
              await page.waitForSelector("#incident-detail-drawer h2", { visible: true });
              await page.keyboard.press("Escape");
              await page.waitForFunction(selector => document.activeElement?.matches(selector), {}, row);
              await page.goBack({ waitUntil: "domcontentloaded" });
              await page.waitForSelector(jobsSignal);
              await page.locator(jobsSignal).click();
              await page.waitForSelector("[data-ui3-core-jobs] tbody tr");
              assert.equal(new URL(page.url()).searchParams.get("status"), "failed");
              const jobs = await page.$eval("[data-ui3-core-jobs] tbody", el => el.textContent);
              assert.match(jobs, /overview\.failed\.fixture/);
              assert.doesNotMatch(jobs, /overview\.completed\.fixture/);
            }
            if (width === 390 && theme === "light") {
              const Worker = require("../../models/WorkerPresence");
              const now = Date.now();
              const fixture = {
                kind: "core",
                role: "worker",
                environment: require("../../services/releaseIdentity").current().environment,
                concurrency: 2,
                health: "up",
                lastSeenAt: new Date(now)
              };
              await Worker.deleteMany({ _id: { $in: ["fixture-busy", "fixture-idle", "fixture-stale"] } });
              await Worker.create([
                {
                  _id: "fixture-busy",
                  host: "queue-worker",
                  ...fixture,
                  activity: [{ id: "0123456789abcdef01234567", name: "core.echo", attempt: 1 }]
                },
                { _id: "fixture-idle", host: "idle-worker", ...fixture },
                { _id: "fixture-stale", host: "old-worker", ...fixture, lastSeenAt: new Date(now - 40000) }
              ]);
              await open(page, "/admin?tab=tasks&taskTab=workers&lang=" + lang, '[data-worker-id="fixture-busy"]');
              await page.waitForFunction(() => {
                const state = id => document.querySelector('[data-worker-id="fixture-' + id + '"] .badge')?.textContent;
                return (
                  state("busy") === App.t("worker_overview.busy") &&
                  state("idle") === App.t("worker_overview.idle") &&
                  state("stale") === App.t("worker_overview.offline")
                );
              });
              await page.locator('[data-worker-id="fixture-busy"] summary').click();
              await page.waitForFunction(() => {
                const link = document.querySelector('[data-worker-id="fixture-busy"][open] a');
                return link?.textContent === App.t("worker_overview.jobs.core_echo");
              });
              assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
              await Worker.updateOne({ _id: "fixture-busy" }, { $set: { activity: [], lastSeenAt: new Date() } });
              await page.waitForFunction(
                () =>
                  document.querySelector('[data-worker-id="fixture-busy"][open] .badge')?.textContent ===
                  App.t("worker_overview.idle")
              );
              if (lang === "vi") {
                const socketId = await page.evaluate(() => App.socket.id);
                const peer = services.realtime.io.sockets.sockets.get(socketId);
                const path = "/api/admin/core/operations/workers";
                const intercept = req =>
                  new URL(req.url()).pathname === path
                    ? req.respond({ status: 403, contentType: "application/json", body: "{}" })
                    : req.continue();
                await page.setRequestInterception(true);
                page.on("request", intercept);
                try {
                  const denied = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 403);
                  peer.emit("permissions:changed", { grants: [] });
                  await denied;
                  await page.waitForFunction(() => !document.querySelector("[data-worker-id]"));
                } finally {
                  await page.setRequestInterception(false);
                  page.off("request", intercept);
                }
                peer.emit("permissions:changed", { grants: ["*"] });
                await page.waitForSelector('[data-worker-id="fixture-busy"]');
              }
            }
            for (const [tab, selector] of [
              ["vpsCapacity", "[data-operations-tool=capacity]"],
              ["cache", "[data-operations-tool=redis]"],
              ["database", "[data-operations-tool=database]"],
              ["browserStorage", "[data-browser-storage-inspector]"]
            ]) {
              await open(page, "/admin?tab=core&coreTab=" + tab + "&lang=" + lang, selector);
              await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
              await page.waitForFunction(
                () => document.querySelector("[data-admin-root]")?.dataset.adminView === "core"
              );
              assert.equal(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
                true,
                tab + " must fit viewport"
              );
              if (tab === "cache") {
                const cacheText = await page.$eval("[data-cache-monitor]", el => el.textContent);
                assert.doesNotMatch(cacheText, /\b(?:L1|L2|CC4)\b/);
                if (first) {
                  const inspector = "[data-operations-tool=redis]";
                  await page.evaluate(() => {
                    const request = App.request;
                    App.request = (url, options) => {
                      const path = new URL(url, location.origin);
                      if (path.pathname.endsWith("/redis/trends"))
                        return Promise.resolve({
                          data: {
                            items: [
                              {
                                at: "2026-11-01T10:00:00Z",
                                identity: "fixture:boot",
                                values: { redisMemoryBytes: 1048576 }
                              },
                              {
                                at: "2026-11-01T10:05:00Z",
                                identity: "fixture:boot",
                                values: { redisMemoryBytes: 2097152 }
                              }
                            ]
                          }
                        });
                      if (path.pathname.endsWith("/redis/keys")) {
                        const next = path.searchParams.has("cursor");
                        if (
                          path.searchParams.get("prefix") !== "fixture:" ||
                          path.searchParams.get("type") !== "string"
                        )
                          throw new Error("Redis cursor reused with different filters");
                        return Promise.resolve({
                          data: {
                            items: [
                              {
                                key: next ? "fixture:second" : "fixture:first",
                                type: "string",
                                ttlMs: -1,
                                category: "data"
                              }
                            ],
                            nextCursor: next ? null : "fixture-cursor"
                          }
                        });
                      }
                      if (path.pathname.endsWith("/redis/detail"))
                        return Promise.resolve({
                          data: {
                            key: options.body.key,
                            state: "available",
                            type: "string",
                            ttlMs: -1,
                            category: "data",
                            value: "redis fixture value"
                          }
                        });
                      return request(url, options);
                    };
                  });
                  await page.$eval("[data-redis-trend-chart]", chart => (chart.closest("details").open = true));
                  await page.waitForSelector("[data-redis-trend-chart] .apexcharts-canvas");
                  await page.$eval("[data-redis-trend-chart]", chart => (chart.closest("details").open = false));
                  await page.waitForFunction(
                    () => !document.querySelector("[data-redis-trend-chart] .apexcharts-canvas")
                  );
                  const prefixInput = inspector + ' input[type="text"]';
                  const keyType = inspector + ' select:has(option[value="string"])';
                  await page.waitForSelector(prefixInput);
                  await page.$eval(prefixInput, input => (input.value = "fixture:"));
                  await page.select(keyType, "string");
                  await clickText(page, inspector + " button", "search");
                  const cursorFooter = '[data-table-id="admin.redis-keys"]';
                  await page.waitForSelector(cursorFooter + " button:not([hidden]):not([disabled])");
                  await page.$eval(prefixInput, input => (input.value = "edited:"));
                  await page.select(keyType, "hash");
                  await page.$eval(cursorFooter + " button:not([hidden]):not([disabled])", button => button.click());
                  await page.waitForFunction(
                    selector => document.querySelector(selector).textContent.includes("fixture:second"),
                    {},
                    inspector
                  );
                  await clickText(page, inspector + " button", "detail");
                  const valueTable = '[data-table-id="admin.redis-value"]';
                  await page.waitForSelector(".app-editor-modal " + valueTable);
                  await page.waitForFunction(() =>
                    document.querySelector(".app-editor-modal tbody")?.textContent.includes("redis fixture value")
                  );
                  await page.keyboard.press("Escape");
                  await page.waitForFunction(selector => !document.querySelector(selector), {}, valueTable);
                }
              }
            }
            await page.evaluate(marker => {
              localStorage.setItem(marker + "_draft", "keep-draft");
              localStorage.setItem(marker + "_theme", "keep-theme");
              localStorage.setItem(marker + "_record", JSON.stringify({ count: 1 }));
              sessionStorage.setItem(marker + "_session", "keep-session");
            }, marker);
            await page.$eval('[data-browser-storage-inspector] [data-kind="local"]', el => el.click());
            await page.waitForSelector("[data-browser-storage-inspector] input[placeholder]");
            await page.evaluate(marker => {
              const input = document.querySelector("[data-browser-storage-inspector] input[placeholder]");
              input.value = marker;
              input.dispatchEvent(new Event("input", { bubbles: true }));
            }, marker);
            await page.waitForFunction(
              marker =>
                [...document.querySelectorAll("[data-browser-storage-inspector] tbody tr")].some(el =>
                  el.textContent.includes(marker + "_record")
                ),
              {},
              marker
            );
            const preserved = await page.evaluate(
              marker => ({
                draft: localStorage.getItem(marker + "_draft"),
                theme: localStorage.getItem(marker + "_theme"),
                session: sessionStorage.getItem(marker + "_session")
              }),
              marker
            );
            assert.deepEqual(preserved, { draft: "keep-draft", theme: "keep-theme", session: "keep-session" });
            await page.evaluate(() => {
              const parsed = BrowserStorageInspector.jsonValue('{"count":2}', "json", { count: 1 });
              if (parsed.count !== 2) throw new Error("JSON parsing failed");
              let rejected = false;
              try {
                BrowserStorageInspector.jsonValue("{bad}", "json");
              } catch {
                rejected = true;
              }
              if (!rejected) throw new Error("Malformed JSON was accepted");
            });
            if (first) {
              const other = await context.newPage();
              await other.goto(base + "/about", { waitUntil: "domcontentloaded" });
              await other.evaluate(marker => localStorage.setItem(marker + "_record", '{"count":3}'), marker);
              await page.waitForFunction(
                marker =>
                  [...document.querySelectorAll("[data-browser-storage-inspector] p")].some(el =>
                    el.textContent.includes(marker + "_record")
                  ),
                {},
                marker
              );
              await other.close();
              await page.evaluate(async marker => {
                const name = marker + "_idb";
                await new Promise((resolve, reject) => {
                  const request = indexedDB.open(name, 1);
                  request.onupgradeneeded = () => request.result.createObjectStore("records", { keyPath: "id" });
                  request.onsuccess = () => {
                    const db = request.result,
                      tx = db.transaction("records", "readwrite");
                    tx.objectStore("records").put({ id: "one", count: 1 });
                    for (let i = 1; i <= 12; i++)
                      tx.objectStore("records").put({ id: "record-" + String(i).padStart(2, "0"), count: i });
                    tx.oncomplete = () => {
                      db.close();
                      resolve();
                    };
                    tx.onerror = () => reject(tx.error);
                  };
                });
                const snapshot = await BrowserStorageInspector.idbPage(name, "records");
                await BrowserStorageInspector.idbWrite(
                  name,
                  "records",
                  snapshot.items[0],
                  { id: "one", count: 2 },
                  false
                );
                let rejected = false;
                try {
                  await BrowserStorageInspector.idbWrite(
                    name,
                    "records",
                    snapshot.items[0],
                    { id: "one", count: 3 },
                    false
                  );
                } catch {
                  rejected = true;
                }
                if (!rejected) throw new Error("IDB CAS accepted stale value");
                const after = await BrowserStorageInspector.idbPage(name, "records");
                if (after.items[0].value.count !== 2) throw new Error("IDB data was overwritten");
                let quota = false;
                try {
                  localStorage.setItem(marker + "_quota", "x".repeat(6 * 1024 * 1024));
                } catch (error) {
                  quota = error.name === "QuotaExceededError";
                }
                localStorage.removeItem(marker + "_quota");
                if (!quota) throw new Error("Expected native localStorage quota rejection");
                if (window.caches) {
                  const cache = await caches.open(marker + "_cache");
                  await cache.put("/ad-owned-fixture", new Response("owned offline data"));
                }
              }, marker);
              await page.$eval('[data-browser-storage-inspector] [data-kind="idb"]', el => el.click());
              await page.waitForFunction(
                marker =>
                  [...document.querySelectorAll("[data-browser-storage-inspector] select option")].some(
                    el => el.value === marker + "_idb"
                  ),
                {},
                marker
              );
              const idbFooter = '[data-table-id="admin.browser-indexed-db"]';
              await page.waitForSelector(idbFooter + ' input[type="number"]');
              await page.$eval(idbFooter + ' input[type="number"]', input => {
                input.value = "2";
                input.form.requestSubmit();
              });
              await page.waitForFunction(() =>
                document.querySelector("[data-browser-storage-inspector] tbody").textContent.includes("record-12")
              );
              assert.equal(await page.$$eval("[data-browser-storage-inspector] tbody tr", rows => rows.length), 3);
              await page.$eval('[data-browser-storage-inspector] [data-kind="cache"]', el => el.click());
              await page.waitForFunction(
                marker =>
                  [...document.querySelectorAll("[data-browser-storage-inspector] select option")].some(
                    el => el.value === marker + "_cache"
                  ),
                {},
                marker
              );
              await page.$eval('[data-browser-storage-inspector] [data-kind="sw"]', el => el.click());
              await page.$eval('[data-browser-storage-inspector] [data-kind="diagnostic"]', el => el.click());
              await page.waitForFunction(() =>
                [...document.querySelectorAll("[data-browser-storage-inspector] button")].some(
                  el => el.textContent === App.t("admin_ops.share_metadata")
                )
              );
              assert.equal(
                await require("../../models/BrowserStorageDiagnostic").countDocuments(),
                0,
                "opening inspector must not upload values or diagnostics"
              );
            }
            if (screenshots) {
              await fs.mkdir(screenshots, { recursive: true });
              await page.screenshot({
                path: screenshots + "/" + lang + "-" + theme + "-" + width + ".png",
                fullPage: true
              });
            }
            proof.push({
              lang,
              theme,
              width,
              overview: true,
              capacity: true,
              redis: true,
              database: true,
              storage: true,
              viewport: true
            });
            first = false;
            await context.close();
          }
      assert.deepEqual(errors, []);
      assert.equal(proof.length, 16);
      if (process.env.AD_OPERATIONS_SCREENSHOT_DIR)
        await fs.writeFile(
          process.env.AD_OPERATIONS_SCREENSHOT_DIR + "/receipt.json",
          JSON.stringify({ checkedAt: new Date().toISOString(), proof, errors }, null, 2)
        );
    } catch (error) {
      if (currentPage && !currentPage.isClosed()) {
        process.stdout.write(
          JSON.stringify(
            await currentPage.evaluate(() => ({
              browserUi: document.querySelector("[data-browser-storage-inspector]")?.textContent,
              options: [...document.querySelectorAll("[data-browser-storage-inspector] option")].map(el => el.value),
              caches: typeof window.caches
            }))
          ) + "\n"
        );
        await fs.mkdir("/tmp/ismd5-ad-browser-proof", { recursive: true });
        await currentPage.screenshot({ path: "/tmp/ismd5-ad-browser-proof/failure.png", fullPage: true });
      }
      process.stdout.write(JSON.stringify(errors) + "\n");
      throw error;
    } finally {
      await browser?.close();
      ops.stop();
      require("../../services/databasePerformance").detach();
      require("../../services/redisInspector").stop();
      services.cacheMonitoring.stop();
      services.databaseHealth.stop();
      services.realtime.close();
      await services.cache.stop();
      await services.realtimeCluster.stop();
      if (server) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.name === "app_ci_admin_operations_browser_20261101")
        await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
