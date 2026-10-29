"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  path = require("node:path");
const mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services");
const User = require("../../models/User"),
  Config = require("../../models/Config");
const cache = require("../../services/cache"),
  cluster = require("../../services/realtimeCluster");
const limiter = require("../../middleware/rateLimit");

test(
  "N8 repeated real navigation retains shell/socket and bounded post-GC resources",
  { timeout: 360000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_navigation_n8_soak" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const oldUrl = process.env.APP_URL;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base },
        { key: "site_logo", value: "/media/logos/favicon.ico" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const evidence = [];
      for (const [width, lang, theme, role] of [
        [320, "vi", "light", "user"],
        [390, "en", "dark", "user"],
        [1280, "en", "light", "admin"]
      ]) {
        await services.config.set("site_theme", theme);
        const user = await User.create({
          name: "N8 " + width,
          username: "n8_" + width,
          email: width + "@example.invalid",
          passwordHash: "unused",
          role,
          settings: { loginAlerts: false }
        });
        const session = await services.auth.createSession(user, { get: () => "N8 isolated soak", ip: "127.0.0.1" });
        const context = await browser.createBrowserContext(),
          page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.setViewport({ width, height: 844 });
        await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
        await page.evaluateOnNewDocument(theme => {
          window.n8Boot = Math.random();
          window.n8Violations = [];
          localStorage.setItem("data-bs-theme", theme);
          document.addEventListener("securitypolicyviolation", e => window.n8Violations.push(e.violatedDirective));
        }, theme);
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/app", { waitUntil: "networkidle0" });
        await page.waitForFunction(() => window.App?.socket?.connected && !document.querySelector(".page-loader.show"));
        const boot = await page.evaluate(() => {
          window.n8Socket = App.socket;
          window.n8Chrome = ["#kt_app_header", "#kt_app_sidebar", "[data-mobile-bottom-nav]"].map(s =>
            document.querySelector(s)
          );
          return window.n8Boot;
        });
        assert.equal(
          await page.$eval("[data-mobile-bottom-nav]", e => Number(e.dataset.mobileNavCount)),
          role === "admin" ? 5 : 4
        );
        assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.bsTheme), theme);
        const cdp = await page.createCDPSession();
        async function globalHandlers() {
          const counts = {};
          for (const expression of ["window", "document", "document.body"]) {
            const { result } = await cdp.send("Runtime.evaluate", { expression, objectGroup: "n8-handlers" });
            const { listeners } = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId });
            for (const item of listeners) {
              const key = expression + ":" + item.type;
              counts[key] = (counts[key] || 0) + 1;
            }
          }
          await cdp.send("Runtime.releaseObjectGroup", { objectGroup: "n8-handlers" });
          return counts;
        }
        const snapshots = [];
        async function sample() {
          await cdp.send("HeapProfiler.collectGarbage");
          const dom = await cdp.send("Memory.getDOMCounters");
          const metrics = await page.metrics();
          const listeners = await page.evaluate(() =>
            Object.fromEntries(
              Object.keys(App.socket._callbacks || {})
                .sort()
                .map(key => [key.slice(1), App.socket.listeners(key.slice(1)).length])
            )
          );
          return { ...dom, heapBytes: metrics.JSHeapUsedSize, listeners, globalHandlers: await globalHandlers() };
        }
        for (let round = 0; round < 10; round++) {
          for (const [route, selector] of [
            ["/wallet", "[data-wallet-balance]"],
            ["/shop?tab=cart", "[data-shop-page]"],
            ["/affiliate", "[data-affiliate-page]"],
            ["/app", "[data-mobile-dashboard]"]
          ]) {
            limiter.reset();
            assert.equal(await page.evaluate(route => App.navigate(route), route), true);
            const readyElement = await page.waitForSelector(selector);
            await readyElement.dispose();
            await page.waitForFunction(() => !document.querySelector(".page-loader.show"));
            assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, route);
            assert.equal(await page.evaluate(() => window.n8Boot), boot);
            assert.equal(
              await page.evaluate(
                () => window.n8Socket === App.socket && window.n8Chrome.every(el => !el || el.isConnected)
              ),
              true
            );
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
          }
          if (round >= 1) snapshots.push(await sample());
        }
        const first = snapshots[0],
          last = snapshots.at(-1);
        for (const item of snapshots) {
          assert.deepEqual(item.globalHandlers, first.globalHandlers, "document/body delegates must not multiply");
          assert.deepEqual(
            item.listeners,
            first.listeners,
            "page socket listeners must return to their warmed baseline"
          );
          assert.ok(item.documents <= first.documents + 2, "documents must stay bounded after GC");
          assert.ok(item.nodes <= first.nodes + 1500, "DOM nodes must stay bounded after GC");
          assert.ok(item.jsEventListeners <= first.jsEventListeners + 64, "DOM handlers must stay bounded after GC");
          assert.ok(item.heapBytes <= first.heapBytes + 16 * 1024 * 1024, "heap budget after GC");
        }
        await page.evaluate(() => {
          const card = document.createElement("div"),
            button = document.createElement("button");
          card.id = "n8-card";
          card.className = "card";
          card.style.cssText = "position:fixed;top:100px;left:20px;z-index:99999";
          button.id = "n8-card-remove";
          button.type = "button";
          button.textContent = "N8 fixture";
          button.setAttribute("data-kt-card-action", "remove");
          button.setAttribute("data-kt-card-confirm", "true");
          button.setAttribute("data-kt-card-confirm-message", "N8 fixture");
          card.append(button);
          document.body.append(card);
          window.n8CardConfirmations = 0;
          window.n8OriginalFire = Swal.fire;
          Swal.fire = function (...args) {
            window.n8CardConfirmations++;
            return window.n8OriginalFire.apply(this, args);
          };
        });
        await page.locator("#n8-card-remove").click();
        await page.waitForFunction(() => Swal.isVisible());
        await page.focus(".swal2-confirm");
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !Swal.isVisible());
        assert.equal(
          await page.evaluate(() => window.n8CardConfirmations),
          1,
          "initial Metronic delegate still handles new cards exactly once"
        );
        assert.equal(
          await page.evaluate(() => document.getElementById("n8-card").isConnected),
          true,
          "cancel retains the card"
        );
        await page.evaluate(() => {
          Swal.fire = window.n8OriginalFire;
          delete window.n8OriginalFire;
          document.getElementById("n8-card").remove();
        });
        assert.deepEqual(errors, []);
        assert.deepEqual(await page.evaluate(() => window.n8Violations), []);
        evidence.push({
          width,
          lang,
          theme,
          role,
          navigations: 40,
          samples: snapshots,
          delta: {
            nodes: last.nodes - first.nodes,
            handlers: last.jsEventListeners - first.jsEventListeners,
            heapBytes: last.heapBytes - first.heapBytes
          }
        });
        await cdp.detach();
        await context.close();
      }
      if (process.env.N8_EVIDENCE_DIR) {
        await fs.mkdir(process.env.N8_EVIDENCE_DIR, { recursive: true });
        await fs.writeFile(path.join(process.env.N8_EVIDENCE_DIR, "soak.json"), JSON.stringify(evidence, null, 2));
      }
      console.log(
        "N8 bounded resource soak",
        evidence.map(({ samples, ...summary }) => summary)
      );
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
