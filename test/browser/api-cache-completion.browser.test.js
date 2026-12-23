const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Wallet = require("../../models/Wallet");
const { sessionCookies, socketClient, deviceFetch } = require("../helpers/core-client");
const uri = process.env.API_CACHE_TEST_MONGO_URI;

async function assertSelectedApiTab(page, key) {
  await page.mouse.move(0, 0);
  await page.waitForFunction(
    key => {
      const button = document.querySelector('[data-api-monitor-tab="' + key + '"]');
      if (!button) return false;
      const style = getComputedStyle(button);
      return (
        button.classList.contains("active") &&
        button.getAttribute("aria-selected") === "true" &&
        parseFloat(style.borderBottomWidth) >= 2 &&
        style.borderBottomColor !== "rgba(0, 0, 0, 0)" &&
        [...document.querySelectorAll("[data-api-monitor-tab]")]
          .filter(other => other !== button)
          .every(other => getComputedStyle(other).color !== style.color)
      );
    },
    {},
    key
  );
  const state = await page.$$eval("[data-api-monitor-tab]", buttons =>
    buttons.map(button => ({
      key: button.dataset.apiMonitorTab,
      active: button.classList.contains("active"),
      selected: button.getAttribute("aria-selected") === "true",
      color: getComputedStyle(button).color
    }))
  );
  assert.deepEqual(
    state.filter(button => button.active).map(button => button.key),
    [key]
  );
  assert.deepEqual(
    state.filter(button => button.selected).map(button => button.key),
    [key]
  );
  assert.ok(
    state
      .filter(button => !button.selected)
      .every(button => button.color !== state.find(button => button.selected).color),
    "the active Metronic tab must be visually distinct from all inactive tabs"
  );
}

test(
  "API/cache real app: BFF cards, socket-only monitor, lifecycle and responsive locale/theme matrix",
  { skip: uri !== "mongodb://127.0.0.1:27017/app_ci_api_cache_20261101", timeout: 360000 },
  async () => {
    await mongoose.connect(uri);
    const marker = crypto.randomBytes(6).toString("hex");
    let server, browser, outsiderSocket;
    const actors = [];
    const addonIds = ["public", "restricted", "paid"].map(kind => "review-" + marker + "-" + kind);
    const receipts = [];
    let stage = "setup";
    try {
      await Config.updateOne({ key: "setup_completed" }, { $set: { value: true, type: "boolean" } }, { upsert: true });
      await Config.updateOne(
        { key: "analytics_enabled" },
        { $set: { value: false, type: "boolean" } },
        { upsert: true }
      );
      await services.config.load();
      const admin = await User.create({
        name: "Cache Review",
        username: "cache_review_" + marker,
        email: marker + "@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      actors.push(admin._id);
      const outsider = await User.create({
        name: "No grant",
        username: "cache_outside_" + marker,
        email: marker + "-other@example.invalid",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      });
      actors.push(outsider._id);
      const Addon = require("../../models/Addon"),
        UserAddon = require("../../models/UserAddon");
      await Addon.insertMany(
        addonIds.map((id, n) => ({
          _id: id,
          digest: String(n + 1).repeat(64),
          enabled: true,
          manifest: {
            id,
            name: "Fixture " + n,
            version: "1.0.0",
            access: n === 1 ? "admin" : "user",
            description: "Owned fixture"
          }
        }))
      );
      await UserAddon.insertMany(addonIds.map(addon => ({ user: outsider._id, addon, enabled: true, pinned: true })));
      await require("../../models/CommerceAddonPolicy").create({
        _id: addonIds[2],
        required: true,
        product: new mongoose.Types.ObjectId()
      });

      await Wallet.create({ user: admin._id, balance: 42000, sequence: 0 });
      await require("../../models/ApiMonitorEvent").insertMany(
        Array.from({ length: 23 }, (_, n) => ({
          requestId: marker + "-history-" + n,
          at: new Date(),
          method: "GET",
          route: "/api/shop/products",
          statusCode: 200,
          success: true,
          response: { data: { token: "fixture-visible-value" } }
        }))
      );
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      // Round-trip on the same socket without changing any subscription.
      services.realtime.io.on("connection", socket => {
        socket.on("fixture:cache-barrier", ack => ack(socket.id));
      });
      services.cacheMonitoring.start();
      const session = await services.auth.createSession(admin, { get: () => "browser fixture", ip: "127.0.0.1" });
      const outsiderSession = await services.auth.createSession(outsider, {
        get: () => "browser fixture",
        ip: "127.0.0.1"
      });
      const headers = { authorization: "Bearer " + outsiderSession.token };
      const summary = await deviceFetch(base + "/api/bff/v1/web/dashboard", { headers }).then(response =>
        response.json()
      );
      assert.equal(summary.data.addons.data.total, 1);
      assert.deepEqual(
        summary.data.addons.data.items.map(item => item.id),
        [addonIds[0]],
        "BFF must enforce both addon role and paid entitlement"
      );
      const legacyCatalog = await deviceFetch(base + "/api/addons", { headers }).then(response => response.json());
      assert.deepEqual(
        legacyCatalog.data.map(item => item.id),
        [addonIds[0]]
      );
      outsiderSocket = await socketClient(base, outsiderSession.token, services.realtime);
      assert.equal((await outsiderSocket.request("cache:watch", true)).error, "forbidden");
      assert.equal((await outsiderSocket.request("api-monitor:watch", true)).error, "forbidden");
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--renderer-process-limit=2"]
      });
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            stage = lang + "/" + theme + "/" + width;
            // Each matrix cell is an independent browser scenario. A fast CI
            // runner must not exhaust the shared fixture's per-minute budget.
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext();
            const page = await context.newPage();
            const errors = [],
              requests = [];
            page.on("pageerror", error => errors.push(error.message));
            page.on("request", request => requests.push(new URL(request.url()).pathname));
            await page.setViewport({ width, height: 900 });
            await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), theme);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            await page.goto(base + "/app", { waitUntil: "networkidle0" });
            await page.waitForFunction(() =>
              /42/.test(document.querySelector("[data-mobile-wallet-balance]")?.textContent || "")
            );
            const bffReads = requests.filter(p => p === "/api/bff/v1/web/dashboard").length;
            assert.ok(
              bffReads >= 1 && bffReads <= 2,
              "one initial read plus at most one socket reconciliation; never duplicate the four legacy sources"
            );
            assert.equal(
              requests.filter(p => ["/api/wallet", "/api/shop/cart", "/api/affiliate"].includes(p)).length,
              0
            );
            assert.equal(await page.$eval("[data-mobile-cart-count]", el => el.textContent), "0");
            await page.goto(base + "/admin?tab=core&coreTab=cache", { waitUntil: "networkidle0" });
            await page.waitForSelector("[data-cache-monitor]");
            await page.waitForFunction(() =>
              document.querySelector("[data-cache-monitor]")?.textContent.includes("/ 120")
            );
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-bs-theme")), theme);
            const count = requests.filter(p => p === "/api/admin/core/cache/monitor").length;
            assert.equal(count, 1);
            if (lang === "vi" && theme === "light" && width === 320) {
              await page.evaluate(() => {
                window.__cachePackets = 0;
                App.socket.on("cache:monitor", () => window.__cachePackets++);
              });
              await page.waitForFunction(() => window.__cachePackets >= 2, { timeout: 15000 });
              assert.equal(
                requests.filter(p => p === "/api/admin/core/cache/monitor").length,
                count,
                "no HTTP polling over two sample intervals"
              );
              await page.evaluate(() => App.navigate("/app"));
              await page.waitForSelector("[data-mobile-dashboard]");
              const barrier = () => page.evaluate(() => App.socket.timeout(5000).emitWithAck("fixture:cache-barrier"));
              const socketId = await barrier();
              const packetsBefore = await page.evaluate(() => window.__cachePackets);
              assert.ok(Number.isInteger(packetsBefore), "AJAX navigation must retain the same browser document");
              services.cacheMonitoring.sample();
              assert.equal(await barrier(), socketId, "cache sampling must use the same live socket");
              assert.equal(
                await page.evaluate(() => window.__cachePackets),
                packetsBefore,
                "leaving Cache must remove its subscription"
              );
            }
            await page.evaluate(() => App.navigate("/admin?tab=core&coreTab=apiMonitor"));
            await page.waitForSelector("[data-api-monitor]");
            await page.waitForSelector('[data-api-monitor] [data-api-monitor-tab="journey"]');
            assert.deepEqual(
              await page.$$eval("[data-api-monitor] [data-api-monitor-tab]", tabs =>
                tabs.map(tab => tab.dataset.apiMonitorTab)
              ),
              ["live", "history", "routes", "management", "journey"]
            );
            assert.equal(await page.$eval('[data-admin-tab="core"]', el => el.classList.contains("active")), true);
            await page.waitForFunction(
              () => !document.body.classList.contains("page-loading") && App.socket?.connected
            );
            const watching = await page.evaluate(
              () =>
                new Promise((resolve, reject) => {
                  const timer = setTimeout(() => reject(new Error("API watch acknowledgement timed out")), 5000);
                  App.socket.emit("api-monitor:watch", true, result => {
                    clearTimeout(timer);
                    resolve(result);
                  });
                })
            );
            assert.equal(watching.watching, true);
            await assertSelectedApiTab(page, "live");
            await context.overridePermissions(base, ["clipboard-read", "clipboard-write"]);
            await page.evaluate(() => fetch("/api/core/openapi.json").then(response => response.json()));
            await page.waitForFunction(() =>
              [...document.querySelectorAll("[data-api-monitor-event]")].some(el =>
                el.textContent.includes("/api/core/openapi.json")
              )
            );
            const copyRow = await page.evaluate(
              () =>
                [...document.querySelectorAll("[data-api-monitor-event]")].find(el =>
                  el.textContent.includes("/api/core/openapi.json")
                ).dataset.apiMonitorEvent
            );
            const copyHandle = await page.evaluateHandle(
              id => document.querySelector('[data-api-monitor-event="' + id + '"] [data-api-monitor-copy]'),
              copyRow
            );
            await copyHandle.asElement().scrollIntoView();
            await page.waitForFunction(
              id => {
                const button = document.querySelector('[data-api-monitor-event="' + id + '"] [data-api-monitor-copy]');
                const rect = button?.getBoundingClientRect();
                return (
                  rect?.width > 0 &&
                  button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
                );
              },
              {},
              copyRow
            );
            await page.locator('[data-api-monitor-event="' + copyRow + '"] [data-api-monitor-copy]').click();
            await copyHandle.dispose();
            await page.waitForFunction(
              async id => {
                try {
                  return JSON.parse(await navigator.clipboard.readText()).requestId === id;
                } catch {
                  return false;
                }
              },
              {},
              copyRow
            );
            const copied = await page.evaluate(() => navigator.clipboard.readText());
            assert.equal(await page.$eval('[data-api-monitor-event="' + copyRow + '"] details', el => el.open), false);
            assert.equal(JSON.parse(copied).response.info.title, "Core API");
            await page.click('[data-api-monitor-tab="routes"]');
            await assertSelectedApiTab(page, "routes");
            await page.select("[data-api-catalog-category]", "wallet");
            assert.ok(await page.$$eval("[data-api-route-id]", rows => rows.length > 0));
            assert.ok(
              await page.$$eval("[data-api-route-id]", rows =>
                rows.every(row => /wallet|deposits/.test(row.dataset.apiRouteId))
              )
            );
            await page.click('[data-api-monitor-tab="history"]');
            await assertSelectedApiTab(page, "history");
            await page.waitForSelector('[data-api-history-filter="q"]');
            const filteredHistory = page.waitForResponse(response => {
              const url = new URL(response.url());
              return (
                url.pathname.endsWith("/api-monitor/history") && url.searchParams.get("q") === marker + "-history-"
              );
            });
            await page.type('[data-api-history-filter="q"]', marker + "-history-");
            await filteredHistory;
            await page.waitForFunction(
              () => document.querySelectorAll("[data-api-monitor-history] [data-api-monitor-event]").length >= 10
            );
            if (lang === "vi" && theme === "light" && width === 320) {
              await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
              await page.waitForFunction(
                () => document.querySelectorAll("[data-api-monitor-history] [data-api-monitor-event]").length >= 20
              );
              await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
              await page.waitForFunction(
                () => document.querySelectorAll("[data-api-monitor-history] [data-api-monitor-event]").length === 23
              );
              const ids = await page.$$eval("[data-api-monitor-history] [data-api-monitor-event]", rows =>
                rows.map(row => row.dataset.apiMonitorEvent)
              );
              assert.equal(new Set(ids).size, 23);
            }
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            await page.click('[data-api-monitor-tab="journey"]');
            await assertSelectedApiTab(page, "journey");
            await page.waitForSelector("[data-journey]");
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            await page.click('[data-api-monitor-tab="management"]');
            await assertSelectedApiTab(page, "management");
            await page.waitForSelector("[data-api-management]");
            assert.equal(await page.$$eval("[data-api-management]", nodes => nodes.length), 1);
            if (lang === "vi" && theme === "light" && width === 320) {
              await page.evaluate(() => App.navigate("/admin?tab=core&coreTab=api"));
              await page.waitForSelector("[data-api-management]");
              assert.equal(await page.$eval('[data-admin-tab="core"]', el => el.classList.contains("active")), true);
            }
            await page.waitForFunction(() => !document.body.classList.contains("page-loading"));
            assert.equal(
              await page.$eval("[data-api-management]", node => /frontend\.|api_monitor_ui\./.test(node.textContent)),
              false,
              "lazy management must receive its complete translation scope"
            );
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            assert.deepEqual(errors, []);
            receipts.push({
              lang,
              theme,
              width,
              bffRequests: bffReads,
              monitorInitialReads: count,
              apiGrouped: true,
              historyReadablePaused: true,
              rawResponseCopy: true,
              managementEmbedded: true,
              noOverflow: true
            });
            if (process.env.API_CACHE_SCREENSHOT_DIR) {
              await fs.mkdir(process.env.API_CACHE_SCREENSHOT_DIR, { recursive: true });
              await page.screenshot({
                fullPage: true,
                path: process.env.API_CACHE_SCREENSHOT_DIR + "/" + lang + "-" + theme + "-" + width + ".png"
              });
            }
            await context.close();
          }
      console.log(JSON.stringify({ browserMatrix: receipts }));
    } catch (error) {
      console.error("API/cache failed stage:", stage);
      for (const page of (await browser?.pages()) || []) {
        console.error(
          await page
            .evaluate(() => ({
              url: location.href,
              loading: document.body.classList.contains("page-loading"),
              focused: document.hasFocus(),
              notices: [...document.querySelectorAll(".toast-body,.alert-light-danger")].map(node => node.textContent)
            }))
            .catch(() => ({}))
        );
        if (process.env.API_CACHE_SCREENSHOT_DIR) {
          await fs.mkdir(process.env.API_CACHE_SCREENSHOT_DIR, { recursive: true });
          await page
            .screenshot({ path: process.env.API_CACHE_SCREENSHOT_DIR + "/failure.png", fullPage: true })
            .catch(() => {});
        }
      }
      throw error;
    } finally {
      await browser?.close();
      outsiderSocket?.ws.close();
      services.cacheMonitoring.stop();
      services.realtime.close?.();
      if (server) await new Promise(resolve => server.close(resolve));
      for (const [model, filter] of [
        [require("../../models/ApiMonitorEvent"), { requestId: { $regex: "^" + marker + "-history-" } }],
        [require("../../models/UserAddon"), { user: { $in: actors } }],
        [require("../../models/CommerceAddonPolicy"), { _id: { $in: addonIds } }],
        [require("../../models/Addon"), { _id: { $in: addonIds } }],
        [Wallet, { user: { $in: actors } }],
        [require("../../models/AffiliateAccount"), { user: { $in: actors } }],
        [require("../../models/AuthSession"), { user: { $in: actors } }],
        [require("../../models/AdminTrustedDevice"), { user: { $in: actors } }],
        [User, { _id: { $in: actors } }]
      ])
        await model.deleteMany(filter);
      services.apiManagement.stop();
      await services.cache.stop();
      await mongoose.disconnect();
    }
  }
);
