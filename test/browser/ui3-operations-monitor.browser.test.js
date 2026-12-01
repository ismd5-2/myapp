"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const monitor = require("../../services/operationalMonitor");
const backup = require("../../services/backup");
const preflight = require("../../services/preflight");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const OperationsCheck = require("../../models/OperationsCheck");
const AlertSlot = require("../../models/OperationsAlertSlot");

test(
  "UI3 Operations monitoring/diagnostics matrix, real settings/API ACL and request lifecycle",
  {
    skip: !process.env.UI3_MONITOR_MONGO_URI && "requires disposable UI3_MONITOR_MONGO_URI",
    timeout: 240000
  },
  async t => {
    assert.match(process.env.UI3_MONITOR_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37089\/app_ci$/);
    await mongoose.connect(process.env.UI3_MONITOR_MONGO_URI, { dbName: "app_ci_ui3_monitor31" });
    const oldUrl = process.env.APP_URL;
    let browser,
      server,
      checks = 0;
    t.mock.method(services.systemHealth, "snapshot", async () => {
      checks++;
      return { disk: { usedPercent: 99 }, memory: { usedPercent: 20 } };
    });
    let backupUnavailable = false;
    t.mock.method(backup, "list", async options => {
      assert.deepEqual(options, { readOnly: true, includeSize: false });
      if (backupUnavailable) throw new Error("fixture backup storage unavailable");
      return [{ createdAt: new Date().toISOString() }];
    });
    try {
      await mongoose.connection.dropDatabase();
      const expectedIncident = new mongoose.Types.ObjectId();
      const logger = require("../../services/logger");
      const originalError = logger.error;
      const alerts = t.mock.method(logger, "error", (message, context) =>
        message === "operations.fixture" ? { _id: expectedIncident } : originalError(message, context)
      );
      const now = Date.now();
      const outcomes = await Promise.all([
        monitor.__test.alertIncident("fixture", now),
        monitor.__test.alertIncident("fixture", now)
      ]);
      assert.ok(outcomes.includes(String(expectedIncident)));
      assert.equal(alerts.mock.calls.filter(call => call.arguments[0] === "operations.fixture").length, 1);
      assert.equal(await monitor.__test.alertIncident("fixture", now), String(expectedIncident));
      await AlertSlot.init();
      await OperationsCheck.init();
      assert.ok((await OperationsCheck.collection.indexes()).some(index => index.expireAfterSeconds === 30 * 86400));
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
      const admin = await makeUser("ui3_monitor_admin", "admin");
      const reader = await makeUser("ui3_monitor_reader", "user", ["system.read"]);
      const outsider = await makeUser("ui3_monitor_none", "user");
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const session = await services.auth.createSession(admin, { get: () => "UI3 monitor", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const root = "[data-ui3-operations]";
      const action = async (page, key) => {
        const handle = await page.waitForFunction(
          key =>
            [...document.querySelectorAll("[data-ui3-operations] button")].find(
              node => node.textContent === App.t("frontend.admin_operations." + key)
            ),
          {},
          key
        );
        await handle.evaluate(node => node.click());
        await handle.dispose();
      };
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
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
            const retry = lang === "en" && theme === "dark" && width === 320;
            if (retry) {
              let fail = true;
              await page.setRequestInterception(true);
              page.on("request", req => {
                if (fail && new URL(req.url()).pathname === "/api/admin/system/monitor") {
                  fail = false;
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture monitor retry" })
                  });
                } else void req.continue();
              });
            }
            await page.goto(base + "/admin?tab=operations", { waitUntil: "networkidle0" });
            if (retry) {
              await page.waitForFunction(() =>
                [...document.querySelectorAll("[data-ui3-operations] button")].some(
                  node =>
                    node.textContent === App.t("frontend.admin_operations.monitor_retry") &&
                    !node.classList.contains("d-none")
                )
              );
              await action(page, "monitor_retry");
            }
            await page.waitForFunction(() => !document.querySelector("#operations-diskPercent")?.disabled);
            assert.equal(
              await page.$eval(root, node => node.textContent.includes("frontend.admin_operations.")),
              false,
              "translations are scoped and resolved"
            );
            assert.equal(
              await page.$$eval("[data-app-infinite-sentinel]", nodes => nodes.length),
              0,
              "bounded snapshots have no fake pager"
            );
            if (width === 320)
              assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            await action(page, "run_installation_preflight");
            await page.waitForFunction(() =>
              document.querySelector("[data-operations-checks]")?.textContent.includes("mongodb")
            );
            const report = await page.evaluate(async () => (await App.request("/api/admin/system/preflight")).data);
            assert.ok(report.checks.length >= 10 && report.checks.length < 20);
            assert.ok(report.checks.some(check => check.name === "mongodb" && check.status === "pass"));
            assert.doesNotMatch(
              JSON.stringify(report),
              /ui3-monitor-fixture-only-secret|0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/
            );
            await action(page, "check_operations_now");
            await page.waitForFunction(() => document.querySelector('[data-operations-issue="disk_usage"]'));
            assert.equal(
              await page.$$eval("[data-operations-result] [data-operations-check]", nodes => nodes.length),
              6
            );
            await page.waitForSelector("[data-operation-check-id]");
            if (retry) {
              backupUnavailable = true;
              await action(page, "check_operations_now");
              await page.waitForFunction(() =>
                document
                  .querySelector('[data-operations-check="backup"]')
                  ?.textContent.includes(App.t("frontend.admin_operations.monitor_state.unavailable"))
              );
              assert.ok(await page.$('[data-operations-issue="disk_usage"]'));
              backupUnavailable = false;
            }
            await page.waitForFunction(() => App.socket?.connected);
            await page.$eval("#operations-diskPercent", input => {
              input.value = "76";
              input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            services.realtime.emitLocalPermission("system.read", "operations:changed", {
              checkedAt: new Date().toISOString(),
              issues: ["LIVE_MONITOR_<img src=x onerror=window.ui3Injection=1>"]
            });
            await page.waitForFunction(() =>
              document.querySelector("[data-operations-result]")?.textContent.includes("LIVE_MONITOR_")
            );
            assert.equal(
              await page.$eval("#operations-diskPercent", input => input.value),
              "76",
              "socket preserves threshold draft"
            );
            assert.equal(await page.$$eval("[data-operations-result] img", nodes => nodes.length), 0);
            if (width !== 390)
              await page.screenshot({ path: "/tmp/ui3-monitor31-" + lang + "-" + theme + "-" + width + ".png" });
            if (retry) {
              await page.evaluate(() => {
                window.ui3Original = App.request;
                window.ui3Pending = [];
                App.request = (url, options) =>
                  url === "/api/admin/system/monitor"
                    ? new Promise(resolve => ui3Pending.push({ resolve, signal: options.signal }))
                    : ui3Original(url, options);
                App.socket.listeners("connect").forEach(fn => fn());
              });
              await page.waitForFunction(() => ui3Pending.length === 1);
              services.realtime.emitLocalPermission("system.read", "operations:changed", {
                checkedAt: new Date().toISOString(),
                issues: ["LATEST_SOCKET"]
              });
              await page.waitForFunction(() =>
                document.querySelector("[data-operations-result]")?.textContent.includes("LATEST_SOCKET")
              );
              await page.evaluate(() =>
                ui3Pending[0].resolve({
                  data: { settings: {}, latest: { checkedAt: new Date().toISOString(), issues: ["OLD_HTTP"] } }
                })
              );
              await page.waitForFunction(
                () => document.querySelector('[data-ui3-operations] [role="status"]')?.textContent === ""
              );
              assert.equal(
                await page.$eval("[data-operations-result]", node => node.textContent.includes("LATEST_SOCKET")),
                true
              );
              await page.evaluate(() => {
                App.request = (url, options) =>
                  url === "/api/admin/system/monitor" || url === "/api/admin/system/preflight"
                    ? new Promise(resolve => ui3Pending.push({ resolve, signal: options.signal }))
                    : ui3Original(url, options);
                App.socket.listeners("connect").forEach(fn => fn());
              });
              await action(page, "run_installation_preflight");
              await page.waitForFunction(() => ui3Pending.length === 3);
            }
            await leave(page);
            assert.equal(await page.evaluate(() => App.socket.listeners("operations:changed").length), 0);
            if (retry) {
              assert.equal(await page.evaluate(() => ui3Pending.slice(1).every(item => item.signal.aborted)), true);
              await page.evaluate(() =>
                ui3Pending.slice(1).forEach(item =>
                  item.resolve({
                    data: {
                      settings: {},
                      latest: { checkedAt: new Date().toISOString(), issues: ["LATE_MONITOR"] },
                      checks: []
                    }
                  })
                )
              );
              assert.equal(await page.evaluate(() => document.body.textContent.includes("LATE_MONITOR")), false);
              await page.evaluate(() => {
                App.request = (url, options) =>
                  url === "/api/admin/system/monitor"
                    ? new Promise(resolve => {
                        window.ui3Initial = { resolve, signal: options.signal };
                      })
                    : ui3Original(url, options);
                document.querySelector('[data-admin-tab="system"]').click();
              });
              await page.waitForSelector('[data-admin-subtab="operations"]');
              await page.$eval('[data-admin-subtab="operations"]', button => button.click());
              await page.waitForFunction(() => window.ui3Initial);
              await leave(page);
              assert.equal(await page.evaluate(() => ui3Initial.signal.aborted), true);
              await page.evaluate(() => ui3Initial.resolve({ data: { settings: {}, latest: null } }));
              assert.equal(await page.$(root), null);
            }
            await context.close();
            console.log("Operations matrix PASS", lang, theme, width);
          }
      const page = await browser.newPage();
      const persisted = await monitor.history({ limit: 2 });
      assert.equal(persisted.items.length, 2);
      assert.ok(persisted.nextCursor);
      const earlier = await monitor.history({ limit: 2, cursor: persisted.nextCursor });
      assert.ok(earlier.items.every(item => !persisted.items.some(previous => previous.id === item.id)));
      const modulePath = require.resolve("../../services/operationalMonitor");
      delete require.cache[modulePath];
      const reloaded = require(modulePath);
      assert.equal((await reloaded.latest()).id, persisted.items[0].id);
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=operations", { waitUntil: "networkidle0" });
      await page.waitForFunction(() => !document.querySelector("#operations-diskPercent")?.disabled);
      await page.$eval("#operations-diskPercent", input => (input.value = "77"));
      const saved = page.waitForResponse(
        res =>
          new URL(res.url()).pathname === "/api/admin/system/monitor" &&
          res.request().method() === "PUT" &&
          res.status() === 200
      );
      await page.$eval("[data-ui3-operations] form", form => form.requestSubmit());
      await saved;
      assert.equal(monitor.settings().diskPercent, 77);
      const diagnostics = await page.evaluate(async () => {
        const r = await fetch("/api/admin/system/diagnostics");
        return { status: r.status, disposition: r.headers.get("content-disposition"), data: await r.json() };
      });
      assert.equal(diagnostics.status, 200);
      assert.match(diagnostics.disposition, /app-diagnostics.json/);
      assert.ok(diagnostics.data.preflight.checks.length >= 10);
      await page.close();
      for (const user of [reader, outsider]) {
        const page = await browser.newPage();
        const auth = await services.auth.createSession(user, { get: () => "UI3 reader", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, auth.token)));
        await page.goto(base + "/admin?tab=operations", { waitUntil: "networkidle0" });
        if (user === reader) {
          await page.waitForSelector("#operations-diskPercent");
          assert.equal(await page.$eval("#operations-diskPercent", input => input.disabled), true);
          assert.equal(await page.$$eval('[data-ui3-operations] button[type="submit"]', nodes => nodes.length), 0);
          assert.equal(
            await page.$$eval("[data-ui3-operations] button", nodes =>
              nodes.some(node => node.textContent === App.t("frontend.admin_operations.check_operations_now"))
            ),
            false
          );
          await action(page, "run_installation_preflight");
          await page.waitForFunction(() =>
            document.querySelector("[data-operations-checks]")?.textContent.includes("mongodb")
          );
        }
        const statuses = await page.evaluate(async () => {
          const token = decodeURIComponent(document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/)?.[1] || "");
          return Promise.all(
            [
              ["/api/admin/system/monitor", "GET"],
              ["/api/admin/system/monitor/history", "GET"],
              ["/api/admin/system/preflight", "GET"],
              ["/api/admin/system/diagnostics", "GET"],
              ["/api/admin/system/monitor/check", "POST"],
              ["/api/admin/system/monitor", "PUT"]
            ].map(
              async ([url, method]) =>
                (
                  await fetch(url, {
                    method,
                    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
                    ...(method === "GET" ? {} : { body: "{}" })
                  })
                ).status
            )
          );
        });
        assert.deepEqual(statuses, user === reader ? [200, 200, 200, 200, 403, 403] : [403, 403, 403, 403, 403, 403]);
        await page.close();
      }
      assert.ok(checks >= 12);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      monitor.stop();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
