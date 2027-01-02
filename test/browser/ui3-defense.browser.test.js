"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { createReadStream } = require("node:fs");
const loadDictionary = require("../../locales");
const path = require("node:path");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Quarantine = require("../../models/SecurityQuarantine");
const DefenseEvent = require("../../models/SecurityDefenseEvent");
const services = require("../../services");
const defense = require("../../services/securityDefense");
const cf = require("../../services/cloudflareDefense");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const { httpClient, socketClient, until } = require("../helpers/core-client");
test(
  "UI3 Security Defense paging, real scoped sockets, lifecycle and ACL matrix",
  {
    skip: !process.env.UI3_DEFENSE_MONGO_URI && "requires disposable UI3_DEFENSE_MONGO_URI",
    timeout: 240000
  },
  async t => {
    assert.match(process.env.UI3_DEFENSE_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:(?:37129|27017)\/app_ci$/);
    await mongoose.connect(process.env.UI3_DEFENSE_MONGO_URI, { dbName: "app_ci_ui3_defense35" });
    const sockets = [];
    let browser,
      server,
      cfChecks = 0,
      underAttacks = 0;
    t.mock.method(cf, "test", async () => {
      cfChecks++;
      return { securityLevel: "medium" };
    });
    t.mock.method(cf, "setUnderAttack", async enabled => {
      underAttacks++;
      await services.config.set("security_cloudflare_managed_under_attack", enabled, "boolean");
      return { enabled };
    });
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
      const admin = await makeUser("ui3_defense_admin", "admin");
      const reader = await makeUser("ui3_defense_reader", "user", ["security.read"]);
      const outsider = await makeUser("ui3_defense_none", "user");
      await Config.create(
        Object.entries({
          setup_completed: true,
          analytics_enabled: false,
          single_login_session: false,
          security_defense_enabled: false
        }).map(([key, value]) => ({ key, value, type: "boolean" }))
      );
      await Config.create({
        key: "table_presentation",
        type: "object",
        value: {
          tables: {
            "admin.security-quarantines": { mode: "scroll", batchSize: 10 },
            "admin.security-events": { mode: "scroll", batchSize: 10 }
          }
        }
      });
      await services.config.load();
      await Quarantine.create(
        Array.from({ length: 107 }, (_, i) => ({
          ip: "203.0.113." + (i + 1),
          reason: "<img src=x onerror=alert(1)>",
          source: i === 0 ? "automatic" : "manual",
          expiresAt: new Date(Date.now() + 3600000)
        }))
      );
      await DefenseEvent.create(
        Array.from({ length: 107 }, (_, i) => ({
          type: "fixture.event",
          level: i === 0 ? "critical" : "info",
          message: "<img src=x onerror=alert(2)>",
          ip: "203.0.113." + (i + 1)
        }))
      );
      const expired = await Quarantine.create({ ip: "203.0.113.254", expiresAt: new Date(Date.now() - 1000) });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      const auth = await services.auth.createSession(admin, { get: () => "UI3 Defense", ip: "127.0.0.1" });
      const client = await httpClient(base, auth.token);
      await require("../helpers/admin-action")(auth.token);

      for (const kind of ["quarantines", "events"]) {
        const ids = [];
        let cursor;
        do {
          const result = await client.request(
            "/api/admin/security-defense/" + kind + "?limit=10" + (cursor ? "&cursor=" + cursor : "")
          );
          assert.equal(result.status, 200);
          ids.push(...result.payload.data.items.map(item => item._id));
          cursor = result.payload.data.nextCursor;
        } while (cursor);
        assert.equal(ids.length, 107);
        assert.equal(new Set(ids).size, 107);
        assert.equal((await client.request("/api/admin/security-defense/" + kind + "?cursor=!!")).status, 400);
      }
      const find = async path => (await client.request("/api/admin/security-defense/" + path)).payload.data;
      const filtered = await find("events?limit=10&page=2&q=fixture&level=info");
      assert.equal(filtered.total, 106);
      assert.equal(filtered.items.length, 10);
      assert.equal((await find("events?ip=203.0.113.1&level=critical&q=fixture")).items.length, 1);
      assert.equal((await find("events?ip=203.0.113.1&level=info")).items.length, 0);
      assert.equal((await find("quarantines?source=automatic&limit=10&page=1")).total, 1);
      assert.equal((await find("quarantines?ip=203.0.113.254")).items.length, 0);
      for (const path of [
        "events?ip=203.0.113",
        "events?level=unknown",
        "events?level=critical&level=info",
        "events?source=manual",
        "quarantines?source=unknown",
        "quarantines?level=info"
      ])
        assert.equal((await client.request("/api/admin/security-defense/" + path)).status, 400, path);
      await Quarantine.deleteOne({ _id: expired._id });
      const legacy = (await client.request("/api/admin/security-defense?limit=30")).payload.data;
      assert.equal(legacy.quarantines.length, 100);
      assert.equal(legacy.events.length, 30);
      const snapshot = (await client.request("/api/admin/security-defense?summary=1")).payload.data;
      assert.equal(snapshot.quarantines, undefined);
      assert.equal(snapshot.events, undefined);
      await defense.init();
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
      };
      const open = async (page, id) => {
        await page.click("#defense-tab-" + id);
        await page.waitForSelector("#defense-pane-" + id + ".active");
      };
      const press = async (page, selector, key) =>
        page.evaluate(
          (selector, key) => {
            const entry = [...document.querySelectorAll(selector)].find(el => el.textContent === App.t(key));
            if (!entry) throw new Error("Missing " + key);
            entry.click();
          },
          selector,
          key
        );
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
            const urls = [];
            page.on("request", req => {
              if (req.url().includes("/api/admin/security-defense")) urls.push(req.url());
            });
            const retry = lang === "en" && theme === "dark" && width === 320;
            if (retry) {
              const failed = new Set();
              await page.setRequestInterception(true);
              page.on("request", req => {
                const url = new URL(req.url());
                if (/\/(quarantines|events)$/.test(url.pathname) && !failed.has(url.pathname)) {
                  failed.add(url.pathname);
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture defense retry" })
                  });
                } else void req.continue();
              });
            }
            await page.goto(base + "/admin?tab=defense", { waitUntil: "networkidle0" });
            assert.equal(
              urls.some(url => /\/(quarantines|events)\?/.test(url)),
              false
            );
            await page.waitForSelector("[data-defense-mode]");
            assert.equal(
              await page.$eval(".defense-no-samples", el => el.textContent),
              await page.evaluate(() => App.t("frontend.security_defense.center.collection_off"))
            );
            await open(page, "policy");
            await page.waitForFunction(() => !!document.querySelector("[data-defense-settings] input:not(:disabled)"));
            await page.waitForSelector("#defense-limit-dynamic-requests");
            const limitsSummary = "details:has([data-defense-request-limits]) > summary";
            assert.equal(await page.$eval(limitsSummary, summary => summary.parentElement.open), false);
            await page.click(limitsSummary);
            assert.equal(await page.$eval(limitsSummary, summary => summary.parentElement.open), true);
            assert.equal(await page.$eval("#defense-limit-dynamic-requests", field => field.value), "360");
            if (lang === "vi" && theme === "light" && width === 320) {
              await page.$eval("[data-defense-request-limits]", form => {
                form.querySelector("#defense-limit-dynamic-requests").value = "500";
                form.querySelector("#defense-limit-dynamic-windowMinutes").value = "2";
                form.requestSubmit();
              });
              await until(async () => {
                const saved = await Config.findOne({ key: "security_request_limits" }).lean();
                return saved?.value.limits.dynamic.requests === 500 && saved.value.limits.dynamic.windowMinutes === 2;
              });
              await page.waitForFunction(
                () => !document.querySelector("[data-defense-request-limits] button[type=submit]").disabled
              );
              const reply = await fetch(base + "/api/core/openapi.json");
              assert.equal(reply.headers.get("RateLimit-Limit"), "360");
              const getAsAdmin = path => fetch(base + path, { headers: { authorization: "Bearer " + auth.token } });
              const adminReply = await getAsAdmin("/api/core/openapi.json");
              assert.equal(adminReply.status, 200);
              assert.equal(adminReply.headers.has("RateLimit-Limit"), false);
              assert.equal((await getAsAdmin("/api/auth/login/methods")).headers.get("RateLimit-Limit"), "500");
              assert.equal(
                await page.evaluate(async () => {
                  const asset = await fetch("/api/admin/assets/js/security-defense.js");
                  return asset.ok && !asset.headers.has("RateLimit-Limit");
                }),
                true
              );
              await page.$eval("[data-defense-request-limits]", form => {
                form.querySelector("button[type=button]").click();
                form.requestSubmit();
              });
              await until(async () => {
                const saved = await Config.findOne({ key: "security_request_limits" }).lean();
                return saved?.value.limits.dynamic.requests === 360 && saved.value.limits.dynamic.windowMinutes === 1;
              });
            }
            console.log("Defense layout", lang, theme, width);
            assert.equal(await page.$eval("[data-defense-mode]", el => el.dataset.defenseMode), "disabled");
            assert.ok(await page.$eval("[data-defense-cloudflare-status]", el => el.textContent));
            assert.equal(
              await page.evaluate(() => App.t("security_defense.mode_disabled") === "security_defense.mode_disabled"),
              false
            );
            await page.waitForFunction(() => App.socket?.connected);
            // Keep scheduled metrics from replacing the one-shot provider state before it is checked.
            await defense.stop();
            try {
              const pendingProvider = defense.snapshot();
              pendingProvider.state.mode = "monitor";
              pendingProvider.cloudflare.actionStatus = "unknown";
              pendingProvider.cloudflare.desiredUnderAttack = true;
              services.realtime.emitLocalPermission("security.read", "security:defense:metrics", pendingProvider);
              await page.waitForFunction(
                () => document.querySelector("[data-defense-mode]")?.dataset.defenseMode === "monitor"
              );
              assert.equal(
                await page.evaluate(
                  () =>
                    [...document.querySelectorAll("[data-defense-cloudflare] button")].find(
                      el => el.textContent === App.t("frontend.security_defense.enable_under_attack")
                    )?.disabled
                ),
                true
              );
              assert.ok(
                await page.$eval("[data-defense-cloudflare-status]", el =>
                  el.textContent.includes(App.t("security_defense.provider_pending"))
                )
              );
              services.realtime.emitLocalPermission("security.read", "security:defense:metrics", defense.snapshot());
              await page.waitForFunction(
                () => document.querySelector("[data-defense-mode]")?.dataset.defenseMode === "disabled"
              );
            } finally {
              await defense.init();
            }
            await open(page, "overview");
            await page.screenshot({ path: "/tmp/ui3-defense35-" + lang + "-" + theme + "-" + width + "-top.png" });
            for (const [id, selector] of [
              ["quarantines", "[data-defense-quarantine]"],
              ["events", "[data-defense-event]"]
            ]) {
              await open(page, id);
              if (retry) {
                const retryButton = "#defense-pane-" + id + " [data-app-infinite-status] button";
                await page.waitForSelector(retryButton, { visible: true });
                await page.$eval(retryButton, button => button.scrollIntoView({ block: "center" }));
                await page.click(retryButton);
              }
              await page.waitForSelector(selector);
              assert.equal(await page.$$eval(selector + " img", els => els.length), 0);
              assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
              await page.$eval(selector + ":last-child", el => el.scrollIntoView({ block: "end" }));
              for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1400 });
              await page.waitForFunction(
                sel => {
                  const rows = document.querySelectorAll(sel);
                  if (rows.length > 10) return true;
                  rows[rows.length - 1]?.scrollIntoView({ block: "center" });
                  return false;
                },
                { polling: 200 },
                selector
              );
            }
            assert.equal(await page.$eval("[data-defense-events]", el => el.querySelectorAll("img").length), 0);
            for (const kind of ["quarantines", "events"])
              assert.ok(urls.some(url => url.includes("/" + kind + "?") && url.includes("cursor=")));
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + theme + width
            );
            await page.$eval("[data-defense-settings] input[type=number]", el => {
              el.value = "17";
            });
            if (lang === "vi" && theme === "light" && width === 1280) {
              await page.waitForNetworkIdle({ idleTime: 200 });
              const before = urls.length;
              await page.evaluate(() => {
                window.defenseTicks = 0;
                App.socket.on("security:defense:metrics", () => defenseTicks++);
              });
              await page.waitForFunction(() => defenseTicks > 0, { timeout: 8000 });
              assert.equal(urls.length, before, "server metrics tick does not poll HTTP or reset cursors");
              assert.equal(await page.$eval("[data-defense-settings] input[type=number]", el => el.value), "17");
            }
            await page.screenshot({
              path: "/tmp/ui3-defense35-" + lang + "-" + theme + "-" + width + ".png",
              fullPage: true
            });
            if (width === 320) {
              await open(page, "quarantines");
              await page.waitForSelector("[data-defense-quarantine]");
              await page.$eval("[data-defense-quarantines]", el => el.scrollIntoView({ block: "start" }));
              await page.screenshot({ path: "/tmp/ui3-defense35-" + lang + "-" + theme + "-table-viewport.png" });
            }
            if (lang === "vi" && theme === "light" && width === 390) {
              await open(page, "quarantines");
              await page.waitForSelector("[data-defense-quarantine]");
              await page.select("#defense-filter-source", "automatic");
              await page.waitForFunction(() => document.querySelector(".defense-ip")?.textContent === "203.0.113.1");
              await page.click(".defense-ip");
              await page.waitForSelector("[data-defense-event]");
              assert.equal(await page.$$eval("[data-defense-event]", els => els.length), 1);
              assert.equal(await page.$eval(".defense-ip-filter", el => el.textContent), "203.0.113.1");
              await page.select("#defense-filter-level", "info");
              await page.waitForFunction(() =>
                document
                  .querySelector("[data-defense-events]")
                  .textContent.includes(App.t("frontend.security_defense.no_defense_events_yet"))
              );
              await page.click(".defense-ip-filter");
              await page.waitForSelector("[data-defense-event]");
              await page.type(".defense-filters input[type=search]", "fixture");
              await page.keyboard.press("Enter");
              await page.waitForSelector("[data-defense-event]");
              await open(page, "policy");
              await page.$eval("[data-defense-settings] input[type=number]", el => {
                el.value = "37";
                el.dispatchEvent(new Event("input", { bubbles: true }));
              });
              await open(page, "events");
              await page.waitForSelector("[data-defense-event]");
              assert.equal(await page.$eval("#defense-filter-level", el => el.value), "info");
              assert.equal(await page.$eval(".defense-filters input[type=search]", el => el.value), "fixture");
              await page.click("[data-defense-reset=events]");
              assert.equal(await page.$eval("#defense-filter-level", el => el.value), "");
              assert.equal(await page.$eval(".defense-filters input[type=search]", el => el.value), "");
              await open(page, "quarantines");
              await page.waitForSelector("[data-defense-quarantine]");
              assert.equal(await page.$eval("#defense-filter-source", el => el.value), "automatic");
              await page.click("[data-defense-toolbar] button");
              await page.waitForSelector("[data-defense-toolbar] button:enabled");
              assert.equal(await page.$eval("[data-defense-settings] input[type=number]", el => el.value), "37");
            }
            if (retry) {
              // Snapshot failure/retry while temporarily disconnected from server snapshots.
              await page.evaluate(() => {
                App.socket.disconnect();
                window.defenseOriginal = App.request;
                App.request = (url, options) =>
                  url.includes("?summary=1")
                    ? Promise.reject(new Error("Fixture snapshot retry"))
                    : defenseOriginal(url, options);
                document.querySelector("[data-defense-toolbar] button").click();
              });
              await page.waitForSelector("[data-defense-retry]");
              await page.evaluate(() => {
                App.request = defenseOriginal;
                document.querySelector("[data-defense-retry]").click();
              });
              await page.waitForFunction(() => !document.querySelector("[data-defense-retry]"));
              await page.evaluate(() => App.socket.connect());
              await page.waitForFunction(() => App.socket.connected);
              await page.waitForNetworkIdle({ idleTime: 300 });
              // The periodic tick is tested above. Isolate the one-shot ordering
              // assertion so a later real tick cannot overwrite its sentinel frame.
              await defense.stop();
              try {
                // Only the summary and the active table reload. Socket metrics supersede older HTTP data.
                await page.evaluate(() => {
                  window.defensePending = [];
                  App.request = (url, options = {}) =>
                    url.startsWith("/api/admin/security-defense")
                      ? new Promise(resolve => defensePending.push({ url, resolve, signal: options.signal }))
                      : defenseOriginal(url, options);
                  document.querySelector("[data-defense-toolbar] button").click();
                });
                await page.waitForFunction(() => defensePending.length === 2);
                assert.ok(await page.evaluate(() => defensePending.some(item => item.url.includes("/quarantines?"))));
                const live = defense.snapshot();
                live.settings.enabled = true;
                live.state.mode = "active";
                live.state.level = "critical";
                live.state.cloudflareProxyObserved = false;
                live.cloudflare.enabled = true;
                live.history = [0, 1, 2].map(i => ({
                  at: new Date(Date.now() - (3 - i) * 10000).toISOString(),
                  rps: 100 + i,
                  errorRate: i * 3
                }));
                live.metrics.rps = 777;
                services.realtime.emitLocalPermission("security.read", "security:defense:metrics", live);
                await page.waitForFunction(() =>
                  document.querySelector("[data-defense-summary]").textContent.includes("777")
                );
                await page.evaluate(
                  old => defensePending.find(item => item.url.includes("?summary=1")).resolve({ data: old }),
                  snapshot
                );
                assert.equal(await page.$eval("[data-defense-summary]", el => el.textContent.includes("777")), true);
                await open(page, "overview");
                await page.waitForSelector("[data-defense-plot] svg");
                assert.equal(await page.$$eval(".defense-alerts .alert", rows => rows.length), 2);
                await page.click('label[for="defense-chart-errorRate"]');
                await page.waitForFunction(() =>
                  document.querySelector(".defense-history-stats").textContent.includes("6%")
                );
                await leave(page);
                assert.equal(await page.evaluate(() => defensePending.every(item => item.signal.aborted)), true);
                await page.evaluate(() => {
                  for (const item of defensePending.filter(item => !item.url.includes("?summary=1")))
                    item.resolve({ data: { items: [], nextCursor: null } });
                  App.request = defenseOriginal;
                });
                assert.equal(await page.$$eval("[data-defense-summary]", els => els.length), 0);
                assert.equal(await page.evaluate(() => App.socket.listeners("security:defense:metrics").length), 0);
              } finally {
                await defense.init();
              }
            }
            await context.close();
            t.diagnostic(lang + "/" + theme + "/" + width + " PASS");
          }
      require("../../middleware/rateLimit").reset();
      await require("../../models/AuthSession").updateOne(
        { _id: (await require("../../services/auth").verifySession(auth.token)).sessionId },
        { $set: { adminActionAt: new Date(Date.now() - 300001) } }
      );
      const password = "ui-fixture-" + require("node:crypto").randomUUID();
      const totp = require("../../services/totp");
      const secret = totp.generateSecret();
      await User.updateOne(
        { _id: admin._id },
        {
          $set: {
            passwordHash: await require("bcrypt").hash(password, 8),
            "settings.f2a.active": true,
            "settings.f2a.secret": require("../../services/secretCrypto").encrypt(secret)
          }
        }
      );
      const page = await browser.newPage();
      await page.setCookie(...(await sessionCookies(base, auth.token)));
      await page.goto(base + "/admin?tab=defense", { waitUntil: "networkidle0" });
      await page.waitForFunction(() => !!document.querySelector("[data-defense-settings] input:not(:disabled)"));
      await open(page, "policy");
      await page.$eval("[data-defense-settings] input[type=number]", el => {
        el.value = "18";
        el.closest("form").requestSubmit();
      });
      await page.waitForSelector('.swal2-popup input[autocomplete="one-time-code"]', { visible: true });
      await page.locator(".swal2-cancel").click();
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.notEqual(defense.settings().perIpRps, 18);
      await page.$eval("[data-defense-settings] input[type=number]", el => {
        el.value = "18";
        el.closest("form").requestSubmit();
      });
      await page.waitForSelector('.swal2-popup input[autocomplete="one-time-code"]', { visible: true });
      await page.type('.swal2-popup input[type="password"]', password);
      await page.type('.swal2-popup input[autocomplete="one-time-code"]', totp.totpAt(secret, Date.now()));
      await page.locator(".swal2-confirm").click();
      await until(() => defense.settings().perIpRps === 18);
      await page.waitForNetworkIdle({ idleTime: 200 });
      await open(page, "quarantines");
      await page.waitForSelector("[data-defense-quarantine]");
      await page.click(".defense-manual > summary");
      await page.$eval("[data-defense-manual]", form => {
        form.querySelector("input").value = "203.0.113.210";
        const inputs = form.querySelectorAll("input");
        inputs[inputs.length - 1].value = "<img src=x onerror=alert(3)>";
        form.requestSubmit();
      });
      await until(async () => !!(await Quarantine.exists({ ip: "203.0.113.210" })));
      await page.waitForFunction(() =>
        document.querySelector("[data-defense-quarantine]")?.textContent.includes("203.0.113.210")
      );
      await press(page, "[data-defense-quarantine] .dropdown-item", "frontend.security_defense.release");
      await page.waitForSelector(".swal2-confirm", { visible: true });
      assert.ok((await page.$eval(".swal2-popup", el => el.textContent)).includes("203.0.113.210"));
      await page.locator(".swal2-confirm").click();
      await until(async () => !(await Quarantine.exists({ ip: "203.0.113.210" })));
      await page.waitForNetworkIdle({ idleTime: 200 });
      await open(page, "policy");
      await press(page, "[data-defense-settings] button", "frontend.security_defense.reset_baseline");
      await page.waitForSelector(".swal2-cancel", { visible: true });
      await page.locator(".swal2-cancel").click();
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal(await require("../../models/AuditLog").exists({ action: "security.baseline_reset" }), null);
      await press(page, "[data-defense-settings] button", "frontend.security_defense.reset_baseline");
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.locator(".swal2-confirm").click();
      await page.waitForNetworkIdle({ idleTime: 200 });
      assert.ok(await require("../../models/AuditLog").exists({ action: "security.baseline_reset" }));
      await page.$eval("[data-defense-cloudflare]", form => {
        const inputs = form.querySelectorAll('input:not([type="checkbox"])');
        inputs[0].value = "a".repeat(32);
        inputs[1].value = "ui3-cloudflare-fixture-token";
        form.requestSubmit();
      });
      await until(() => cf.settings().hasToken);
      await page.waitForNetworkIdle({ idleTime: 200 });
      assert.equal(await page.$eval('[data-defense-cloudflare] input[type="password"]', el => el.value), "");
      assert.equal(JSON.stringify(defense.snapshot()).includes("ui3-cloudflare-fixture-token"), false);
      const entry = await require("../../models/AuditLog").findOne({ action: "security.cloudflare_settings" }).lean();
      assert.ok(entry?.metadata?.tokenUpdated);
      assert.equal(JSON.stringify(entry).includes("ui3-cloudflare-fixture-token"), false);
      await press(page, "[data-defense-cloudflare] button", "frontend.admin_operations.test_connection");
      await until(() => cfChecks === 1);
      await page.evaluate(() => {
        App.confirm = async () => false;
      });
      await press(page, "[data-defense-cloudflare] button", "frontend.security_defense.enable_under_attack");
      assert.equal(underAttacks, 0);
      await page.evaluate(() => {
        App.confirm = async () => true;
      });
      await press(page, "[data-defense-cloudflare] button", "frontend.security_defense.enable_under_attack");
      await until(() => underAttacks === 1);
      await page.close();
      for (const user of [reader, outsider]) {
        require("../../middleware/rateLimit").reset();
        const session = await services.auth.createSession(user, { get: () => "UI3 Defense ACL", ip: "127.0.0.1" });
        const api = await httpClient(base, session.token),
          statuses = [];
        for (const [url, method] of [
          ["?summary=1", "GET"],
          ["/quarantines?limit=10", "GET"],
          ["/events?limit=10", "GET"],
          ["/settings", "PUT"],
          ["/request-limits", "PUT"],
          ["/quarantine", "POST"],
          ["/quarantine/release", "POST"],
          ["/cloudflare/test", "POST"],
          ["/cloudflare/under-attack", "POST"]
        ])
          statuses.push(
            (await api.request("/api/admin/security-defense" + url, method, method === "GET" ? undefined : {})).status
          );
        assert.deepEqual(
          statuses,
          user === reader
            ? [200, 200, 200, 403, 403, 403, 403, 403, 403]
            : [403, 403, 403, 403, 403, 403, 403, 403, 403]
        );
        if (user === reader) {
          const page = await browser.newPage();
          await page.setViewport({ width: 320, height: 844 });
          await page.setCookie(...(await sessionCookies(base, session.token)));
          await page.goto(base + "/admin?tab=defense", { waitUntil: "networkidle0" });
          await open(page, "quarantines");
          await page.waitForSelector("[data-defense-quarantine]");
          assert.equal(
            await page.$$eval("[data-defense-settings] input,[data-defense-cloudflare] input", els =>
              els.every(el => el.disabled)
            ),
            true
          );
          assert.equal(
            await page.$$eval("[data-defense-manual], [data-defense-quarantine] .dropdown", els => els.length),
            0
          );
          await page.waitForFunction(() => App.socket?.connected);
          const before = await page.$eval("[data-defense-summary]", el => el.textContent);
          services.realtime.emitLocalPermission("security.read", "security:defense:metrics", defense.snapshot());
          assert.ok(before);
          await page.close();
        }
      }
      const readerSession = await services.auth.createSession(reader, {
        get: () => "UI3 scoped socket",
        ip: "127.0.0.1"
      });
      const outsiderSession = await services.auth.createSession(outsider, {
        get: () => "UI3 denied socket",
        ip: "127.0.0.1"
      });
      const allowedSocket = await socketClient(base, readerSession.token, services.realtime);
      sockets.push(allowedSocket);
      const deniedSocket = await socketClient(base, outsiderSession.token, services.realtime);
      sockets.push(deniedSocket);
      const scoped = defense.snapshot();
      scoped.metrics.rps = 999;
      services.realtime.emitLocalPermission("security.read", "security:defense:metrics", scoped);
      await until(() =>
        allowedSocket.events.some(([name, data]) => name === "security:defense:metrics" && data.metrics.rps === 999)
      );
      assert.equal(
        deniedSocket.events.some(([name]) => name === "security:defense:metrics"),
        false
      );
      assert.equal(JSON.stringify(allowedSocket.events).includes("ui3-cloudflare-fixture-token"), false);
      for (const client of sockets) client.ws.close();
      await Quarantine.deleteMany({});
      await DefenseEvent.deleteMany({});
      await defense.init();
      const emptyPage = await browser.newPage();
      await emptyPage.setCookie(...(await sessionCookies(base, auth.token)));
      await emptyPage.goto(base + "/admin?tab=defense", { waitUntil: "networkidle0" });
      await open(emptyPage, "quarantines");
      await emptyPage.waitForFunction(() =>
        document
          .querySelector("[data-defense-quarantines]")
          ?.textContent.includes(App.t("frontend.security_defense.no_quarantined_ips"))
      );
      await open(emptyPage, "events");
      await emptyPage.waitForFunction(() =>
        document
          .querySelector("[data-defense-events]")
          ?.textContent.includes(App.t("frontend.security_defense.no_defense_events_yet"))
      );
      await emptyPage.close();
      assert.deepEqual(errors, []);
    } finally {
      for (const client of sockets) client.ws.close();
      await browser?.close();
      defense.stop();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);

test(
  "Cloudflare edits and reviews DNS in the live table, keeping creation in a dialog",
  { timeout: 45000 },
  async t => {
    const server = createServer((req, res) => {
      if (/^\/plugins\/custom\/datatables\/datatables\.bundle\.(js|css)$/.test(req.url)) {
        res.setHeader("Content-Type", req.url.endsWith(".js") ? "text/javascript" : "text/css");
        return createReadStream(path.resolve(__dirname, "../../public" + req.url)).pipe(res);
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><main data-admin-root data-admin-panel id="panel" class="p-4"></main>'
      );
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    t.after(() => browser.close());
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage();
      await page.evaluateOnNewDocument(() => {
        window.config = { analytics: { enabled: false } };
      });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.setDefaultTimeout(5000);
      await page.setViewport({ width, height: 860 });
      await page.goto("http://127.0.0.1:" + server.address().port);
      for (const file of [
        "public/plugins/global/plugins.bundle.css",
        "public/css/style.bundle.css",
        "public/css/web-ui.css",
        "admin-assets/css/admin-navigation.css"
      ])
        await page.addStyleTag({ path: path.resolve(__dirname, "../..", file) });
      for (const file of [
        "public/plugins/global/plugins.bundle.js",
        "public/js/ui-feedback.js",
        "public/js/scripts.js",
        "public/js/table-scroll.js",
        "public/js/ui-components.js",
        "public/js/ui-editors.js",
        "admin-assets/js/admin/cloudflare-manager.js"
      ])
        await page.addScriptTag({ path: path.resolve(__dirname, "../..", file) });
      const messages = loadDictionary(width === 390 ? "en" : "vi").cloudflare_manager;
      await page.evaluate(messages => {
        if (innerWidth === 390) document.documentElement.dataset.bsTheme = "dark";
        const zone = { id: "a".repeat(32), name: "fixture.example", dnsEnabled: true };
        const record = {
          id: "b".repeat(32),
          name: "www.fixture.example",
          type: "A",
          content: "192.0.2.3",
          ttl: 1,
          proxied: true,
          proxiable: true
        };
        const records = [
          record,
          {
            ...record,
            id: "c".repeat(32),
            type: "MX",
            content: "mail.fixture.example",
            priority: 0,
            ttl: 300,
            proxied: false
          },
          {
            ...record,
            id: "d".repeat(32),
            type: "CAA",
            data: { flags: 0, tag: "issue", value: "ca.example" },
            proxied: false
          },
          { ...record, id: "e".repeat(32), type: "TXT", content: "<b>txt</b>" + "x".repeat(180), proxied: false },
          { ...record, id: "f".repeat(32), type: "NS", content: "ns.fixture.example" }
        ];
        window.applies = 0;
        window.previews = [];
        window.App.t = key => messages[key.split(".").at(-1)] || key;
        App.adminUI = { tableText: key => key };
        App.toast = text => {
          window.notice = text;
        };
        App.request = async (url, options = {}) => {
          if (url.includes("table-presentation"))
            return { data: { mode: innerWidth === 390 ? "scroll" : "page", pageSize: 50, batchSize: 50 } };
          if (url.endsWith("/zones")) return { data: { items: [zone] } };
          if (url.includes("/records?")) {
            const type = new URL(url, location.href).searchParams.get("type");
            const items = records.filter(row => !type || row.type === type);
            return { data: { items, total: items.length } };
          }
          if (url.endsWith("/preview")) {
            const body = options.body;
            window.previews.push(body);
            if (window.deferPreview)
              await new Promise(resolve => {
                window.releasePreview = resolve;
              });
            return {
              data: {
                id: "plan",
                action: body.action,
                before: records.filter(row => row.id === body.recordId),
                desired: [body.record]
              }
            };
          }
          if (url.endsWith("/operations/plan")) {
            if (window.stale) throw Object.assign(new Error("Conflict"), { status: 409 });
            window.applies++;
            record.content = window.previews.at(-1).record.content;
            return { data: { state: "saved" } };
          }
          return { data: { ...zone, overview: { state: "confirmed", value: {} } } };
        };
        window.mount = full => window.mountCloudflareManager(document.querySelector("#panel"), { has: () => full });
        window.unmount = window.mount(true);
      }, messages);
      const click = async key => {
        const handle = await page
          .waitForFunction(
            label =>
              Array.from(document.querySelectorAll("button")).find(
                node => node.textContent === label && !node.disabled && node.checkVisibility()
              ),
            {},
            messages[key]
          )
          .catch(error => {
            throw new Error("Missing button " + key + ": " + errors.join("; ") + " " + error.message);
          });
        await handle.evaluate(button => button.click());
      };
      const editor = "tbody .cf-dns-editor";
      const edit = async index => {
        await page.click("tbody tr:nth-child(" + index + ") [data-dns-edit]");
        await page.waitForSelector(editor, { visible: true });
        assert.equal(await page.$(".modal, .modal-backdrop"), null);
      };
      const fits = async () => {
        assert.ok(
          await page.$eval(
            ".cf-dns-table",
            el =>
              el.scrollWidth <= el.clientWidth + 1 &&
              document.documentElement.scrollWidth <= innerWidth + 1 &&
              Array.from(el.querySelectorAll("tbody tr")).every(
                row => row.scrollHeight <= row.clientHeight + 1 || getComputedStyle(row).display === "table-row"
              )
          ),
          "overflow at " + width
        );
      };
      await click("dns");
      await page.waitForSelector("[data-dns-edit]");
      assert.equal((await page.$$("[data-dns-edit]")).length, 4);
      assert.equal(await page.$("tbody b"), null);
      await fits();
      await edit(1);
      await fits();
      assert.equal(await page.$eval(editor + ' input[type="number"]', el => el.disabled), true);
      const value = editor + " label:nth-child(2) input";
      assert.equal(await page.$eval(value, el => el.value), "192.0.2.3");
      await page.$eval(value, el => {
        el.value = "192.0.2.4";
      });
      await click("preview");
      await page.waitForSelector(editor + " pre", { visible: true });
      assert.equal(await page.evaluate(() => window.previews[0].recordId), "b".repeat(32));
      assert.deepEqual(
        await page.$$eval(editor + " pre", nodes => nodes.map(n => n.textContent.match(/192\.0\.2\.\d/)[0])),
        ["192.0.2.3", "192.0.2.4"]
      );
      await fits();
      assert.equal(await page.evaluate(() => window.applies), 0);
      assert.equal(await page.$(".modal"), null);
      await click("review_back");
      assert.equal(await page.$eval(value, el => el.value), "192.0.2.4");
      await page.evaluate(() => {
        window.stale = true;
      });
      await click("preview");
      await click("apply_plan");
      await page.waitForSelector(editor + ' [role="alert"]', { visible: true });
      assert.equal(await page.$eval(value, el => el.value), "192.0.2.4");
      await page.evaluate(() => {
        window.stale = false;
      });
      await click("preview");
      await click("apply_plan");
      await page.waitForFunction(
        () => window.applies === 1 && document.querySelector("tbody .cf-dns-value")?.textContent === "192.0.2.4"
      );
      await edit(2);
      await page.$eval(editor + ' input[type="number"]', el => {
        el.value = "30";
      });
      await click("preview");
      assert.equal(await page.evaluate(() => window.previews.length), 3);
      await page.$eval(editor + ' input[type="number"]', el => {
        el.value = "600";
      });
      await click("preview");
      assert.equal(await page.evaluate(() => window.previews.at(-1).record.ttl), "600");
      assert.equal(await page.evaluate(() => window.previews.at(-1).record.priority), "0");
      await click("cancel");
      await edit(3);
      await click("preview");
      assert.deepEqual(await page.evaluate(() => window.previews.at(-1).record.data), {
        flags: "0",
        tag: "issue",
        value: "ca.example"
      });
      await click("cancel");
      await edit(4);
      assert.ok(await page.$eval(editor + " textarea", el => el.value.startsWith("<b>txt</b>")));
      await page.keyboard.press("Escape");
      await page.waitForSelector(editor, { hidden: true });
      await edit(1);
      await page.evaluate(() => {
        window.deferPreview = true;
      });
      await click("preview");
      await click("cancel");
      await edit(1);
      await page.evaluate(() => window.releasePreview());
      await page.waitForSelector(value, { visible: true });
      await click("cancel");
      await page.select(".cf-dns-filters select", "MX");
      await page.waitForFunction(
        () => document.querySelectorAll("tbody tr").length === 1 && !document.querySelector(".cf-dns-editor")
      );
      await click("add");
      await page.waitForSelector(".modal.show textarea", { visible: true });
      await click("preview");
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector(".modal"));
      await page.evaluate(() => window.releasePreview());
      await click("subdomain");
      await page.waitForSelector(".modal.show", { visible: true });
      await page.evaluate(() => {
        window.unmount();
        document.querySelector("#panel").replaceChildren();
        window.unmount = window.mount(false);
      });
      await click("dns");
      await page.waitForSelector("tbody .cf-dns-value");
      assert.equal(await page.$(".modal, .modal-backdrop, [data-dns-edit]"), null);
      assert.equal(await page.evaluate(() => window.applies), 1);
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
);
