"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services");
const User = require("../../models/User"),
  Config = require("../../models/Config"),
  AuthSession = require("../../models/AuthSession");
const manager = require("../../services/addons/manager"),
  pkg = require("../../services/addons/package"),
  example = require("../../services/addons/example"),
  native = require("../../services/addons/native");
const cache = require("../../services/cache"),
  cluster = require("../../services/realtimeCluster"),
  limiter = require("../../middleware/rateLimit");
const { httpClient } = require("../helpers/core-client");

test(
  "N7 real scope/shell pair matrix, native handoff, faults, security and mobile PWA smoke",
  { timeout: 600000 },
  async t => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    const oldRoot = process.env.ADDON_ROOT,
      oldUrl = process.env.APP_URL;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "navigation-n7-"));
    process.env.ADDON_ROOT = root;
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_navigation_n7_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_logo", value: "/media/logos/favicon.ico", type: "string" }
      ]);
      await services.config.load();
      const users = await User.create(
        ["admin", "user"].map(role => ({
          name: "N7 " + role,
          username: "n7_" + role,
          email: role + "@example.invalid",
          passwordHash: "unused",
          role,
          settings: { loginAlerts: false }
        }))
      );
      const sessions = [];
      for (const user of users)
        sessions.push(await services.auth.createSession(user, { get: () => "N7 browser", ip: "127.0.0.1" }));
      const adminClient = await httpClient(base, sessions[0].token);
      for (const id of ["navigation-sample", "personal-profile"]) {
        const archive = (
          id === "personal-profile"
            ? await example(id)
            : await pkg.archiveDirectory(path.join(__dirname, "../fixtures/addons/navigation-sample"))
        ).toString("base64");
        const info = await manager.inspect(archive);
        if (id === "navigation-sample") await manager.approveTrust(archive, users[0]._id);
        await manager.install(
          { archive, digest: info.digest, capabilityApproval: info.capabilityDiff.fingerprint },
          users[0]._id
        );
        await manager.enabled(id, true);
      }
      let profile = (await adminClient.request("/api/addons/personal-profile/me")).payload.data;
      profile.draft.slug = "n7-owner";
      profile.draft.title = "N7 public profile";
      profile.draft.bio = "Public N7 biography";
      profile = (
        await adminClient.request("/api/addons/personal-profile/draft", "PUT", {
          version: profile.version,
          content: profile.draft
        })
      ).payload.data;
      assert.equal(
        (
          await adminClient.request("/api/addons/personal-profile/publish", "POST", {
            version: profile.version,
            confirm: true
          })
        ).status,
        200
      );
      assert.equal(
        (await adminClient.request("/api/addons/personal-profile/homepage", "PUT", { enabled: true, confirm: true }))
          .status,
        200
      );
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [],
        evidence = [];
      const groups = [
        { scope: "protected", layout: "metronic", source: "/app", target: "/wallet" },
        { scope: "protected", layout: "metronic", source: "/profile", target: "/profile?tab=security" },
        {
          scope: "appearance",
          layout: "metronic",
          source: "/addons/navigation-sample",
          target: "/addons/navigation-sample"
        },
        { scope: "appearance", layout: "standalone", source: "/", target: "/share/personal-profile/n7-owner" }
      ];
      async function ready(page) {
        await page.waitForFunction(() => !!window.App?.navigate);
        await page.waitForFunction(() => !document.body.classList.contains("page-loading"));
      }
      async function open(actor, width, lang, theme, mode) {
        limiter.reset();
        await services.config.set("site_theme", theme);
        await services.config.set("site_page_loader", mode);
        const context = await browser.createBrowserContext(),
          page = await context.newPage();
        await page.setViewport({ width, height: 850 });
        if (width === 390)
          await page.setUserAgent(
            "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
          );
        await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
        await page.evaluateOnNewDocument(theme => {
          window.n7Boot = Math.random();
          window.n7Violations = [];
          localStorage.setItem("data-bs-theme", theme);
          document.addEventListener("securitypolicyviolation", e => window.n7Violations.push(e.violatedDirective));
        }, theme);
        page.on("pageerror", error => errors.push(error.message));
        await page.setCookie(
          { name: "lang", value: lang, url: base },
          ...(actor == null ? [] : [...(await sessionCookies(base, sessions[actor].token))])
        );
        return { page, context };
      }
      await t.test("scope pairs", async () => {
        for (const [width, lang, theme, mode] of [
          [390, "vi", "light", "skeleton"],
          [390, "en", "dark", "metronic"],
          [1280, "vi", "dark", "metronic"],
          [1280, "en", "light", "skeleton"]
        ]) {
          const { page, context } = await open(0, width, lang, theme, mode);
          for (const from of groups)
            for (const to of groups) {
              limiter.reset();
              await page.goto(base + from.source, { waitUntil: "networkidle0" });
              await ready(page);
              const boot = await page.evaluate(() => window.n7Boot);
              await page.evaluate(() => {
                window.n7Chrome = [
                  document.querySelector("#kt_app_header"),
                  document.querySelector("#kt_app_sidebar"),
                  document.querySelector("[data-mobile-bottom-nav]")
                ];
              });
              const ajax = from.layout === "metronic" && to.layout === "metronic" && from.scope === to.scope;
              if (ajax) {
                assert.equal(await page.evaluate(route => App.navigate(route), to.target), true);
                await ready(page);
                assert.equal(await page.evaluate(() => window.n7Boot), boot);
                assert.equal(await page.evaluate(() => window.n7Chrome.every(el => !el || el.isConnected)), true);
              } else {
                await Promise.all([
                  page.waitForNavigation({ waitUntil: "networkidle0" }),
                  page.evaluate(route => App.navigate(route), to.target)
                ]);
                await ready(page);
                assert.notEqual(await page.evaluate(() => window.n7Boot), boot);
              }
              assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, to.target);
              assert.equal(await page.$eval('meta[name="app-layout"]', el => el.content), to.layout);
              assert.equal(await page.$eval('meta[name="app-csp-scope"]', el => el.content), to.scope);
              assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
              assert.equal(await page.evaluate(() => document.documentElement.dataset.bsTheme), theme);
              assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1), true);
              assert.deepEqual(await page.evaluate(() => window.n7Violations), []);
              console.log("N7 pair", { width, lang, from: from.source, to: to.target, ajax });
              evidence.push({
                width,
                lang,
                theme,
                mode,
                from: from.source,
                to: to.target,
                navigation: ajax ? "ajax" : "native"
              });
            }
          // Guest remains public; protected and account destinations use real native auth redirects.
          const guest = await open(null, width, lang, theme, mode);
          await guest.page.goto(base + "/", { waitUntil: "networkidle0" });
          await ready(guest.page);
          await Promise.all([
            guest.page.waitForNavigation({ waitUntil: "networkidle0" }),
            guest.page.evaluate(() => App.navigate("/app"))
          ]);
          assert.match(guest.page.url(), /\/auth\/login/);
          assert.equal(await guest.page.$("[data-mobile-dashboard]"), null);
          await guest.context.close();
          await context.close();
        }
        assert.equal(evidence.length, 64);
        assert.deepEqual(errors, []);
      });
      await t.test("faults and PWA guards", async () => {
        const { page, context } = await open(0, 390, "vi", "light", "skeleton");
        const handoffs = [];
        await page.exposeFunction("n7NativeHandoff", data => handoffs.push(data));
        limiter.reset();
        await page.goto(base + "/app", { waitUntil: "networkidle0" });
        await ready(page);
        // Actual service worker owns document fallback, but never caches account/API fragments.
        await page.evaluate(async () => {
          await navigator.serviceWorker.ready;
        });
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        let fault = "",
          heldSlow = null,
          reads = 0;
        page.on("request", request => {
          const url = new URL(request.url()),
            ajax = request.headers()["x-requested-page"] === "ajax";
          if (url.searchParams.has("n7fault") && ajax) {
            reads++;
            if (fault === "network") return request.abort("failed");
            if (fault === "redirect")
              return request.respond({ status: 302, headers: { location: "/profile?redirected=1" } });
            if (fault === "scope")
              return request.respond({
                status: 200,
                contentType: "text/html",
                headers: {
                  "x-app-page-version": "2",
                  "x-app-page-mode": "fragment",
                  "x-app-layout": "metronic",
                  "x-app-csp-scope": "appearance",
                  "x-app-fragment-target": "#kt_app_content_container"
                },
                body: "<div data-n7-forged><script>window.n7Forged=true;</script>Wrong scope</div>"
              });
            if (fault === "slow") {
              heldSlow = request;
              return;
            }
          }
          return request.continue();
        });
        for (const kind of ["scope", "network", "redirect"]) {
          limiter.reset();
          fault = "";
          await page.goto(base + "/app", { waitUntil: "networkidle0" });
          await ready(page);
          const boot = await page.evaluate(() => window.n7Boot);
          fault = kind;
          reads = 0;
          const before = handoffs.length;
          if (kind === "scope")
            await page.$eval('meta[name="app-csp-scope"]', element => {
              element.content = "appearance";
            });
          console.log("N7 fault", kind);
          await Promise.all([
            page.waitForNavigation({ waitUntil: "networkidle0" }),
            page.evaluate(() => {
              const loader = document.querySelector(".page-loader");
              const observer = new MutationObserver(() => {
                if (loader.classList.contains("show") && !loader.classList.contains("app-route-loader")) {
                  window
                    .n7NativeHandoff({
                      boot: window.n7Boot,
                      show: true,
                      aria: loader.getAttribute("aria-hidden"),
                      forged: !!document.querySelector("[data-n7-forged]") || !!window.n7Forged
                    })
                    .catch(() => {});
                  observer.disconnect();
                }
              });
              observer.observe(loader, { attributes: true });
              App.navigate("/wallet?n7fault=1").catch(error => console.error(error));
            })
          ]);
          await ready(page);
          const handoff = handoffs.slice(before).find(item => item.boot === boot);
          assert.ok(handoff, kind);
          assert.equal(handoff.show, true);
          assert.equal(handoff.aria, "false");
          assert.equal(handoff.forged, false);
          assert.notEqual(await page.evaluate(() => window.n7Boot), boot);
          assert.equal(reads, 1);
          assert.deepEqual(await page.evaluate(() => window.n7Violations), []);
          if (kind === "redirect") assert.equal(new URL(page.url()).pathname, "/profile");
        }
        fault = "";
        limiter.reset();
        await page.goto(base + "/app", { waitUntil: "networkidle0" });
        await ready(page);
        fault = "slow";
        reads = 0;
        await page.evaluate(() => {
          window.n7Pending = App.navigate("/wallet?n7fault=slow");
        });
        await page.waitForSelector("[data-page-loader-error]", { visible: true, timeout: 20000 });
        assert.equal(
          await page.evaluate(() => document.querySelector(".page-loader").classList.contains("app-route-loader")),
          true
        );
        assert.equal(
          await page.evaluate(
            () =>
              document.querySelector("#kt_app_header").isConnected &&
              document.querySelector("[data-mobile-bottom-nav]").isConnected
          ),
          true
        );
        if (process.env.N7_EVIDENCE_DIR) {
          await fs.mkdir(process.env.N7_EVIDENCE_DIR, { recursive: true });
          await page.screenshot({ path: process.env.N7_EVIDENCE_DIR + "/390-vi-slow.png" });
        }
        await page.locator("[data-page-loader-error] button:last-child").click();
        assert.equal(reads, 1);
        assert.ok(heldSlow);
        await heldSlow.continue();
        await page.evaluate(() => window.n7Pending);
        await ready(page);
        fault = "";
        // Keyboard and Back/Forward use the protected AJAX navigation.
        await page.evaluate(() => {
          const anchor = document.createElement("a");
          anchor.href = "/profile?tab=security";
          anchor.textContent = "N7 keyboard";
          anchor.id = "n7-keyboard";
          document.querySelector("#kt_app_content_container").prepend(anchor);
          anchor.focus();
        });
        await page.keyboard.press("Enter");
        await page.waitForFunction(() => location.pathname === "/profile");
        await ready(page);
        assert.equal(new URL(page.url()).pathname, "/profile");
        await page.goBack();
        await ready(page);
        assert.equal(new URL(page.url()).pathname, "/wallet");
        await page.goForward();
        await ready(page);
        assert.equal(new URL(page.url()).pathname, "/profile");
        await page.goto(base + "/app", { waitUntil: "networkidle0" });
        await ready(page);
        page.removeAllListeners("request");
        await page.setRequestInterception(false);
        await page.setBypassServiceWorker(false);
        const worker = browser
          .targets()
          .find(target => target.type() === "service_worker" && target.browserContext() === context);
        assert.ok(worker);
        const workerSession = await worker.createCDPSession();
        await workerSession.send("Network.enable");
        await workerSession.send("Network.emulateNetworkConditions", {
          offline: true,
          latency: 0,
          downloadThroughput: 0,
          uploadThroughput: 0
        });
        await page.setOfflineMode(true);
        await Promise.all([
          page.waitForNavigation({ waitUntil: "domcontentloaded" }),
          page.evaluate(() => App.navigate("/profile?offline=1"))
        ]);
        assert.match(await page.title(), /offline|ngoại tuyến/i);
        await page.setOfflineMode(false);
        await workerSession.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1
        });
        await workerSession.detach();
        await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.locator("button").click()]);
        await ready(page);
        assert.deepEqual(await page.evaluate(() => window.n7Violations), []);
        await page.goto(base + "/app", { waitUntil: "networkidle0" });
        await ready(page);
        const cached = await page.evaluate(async () => {
          const urls = [];
          for (const key of await caches.keys())
            for (const request of await (await caches.open(key)).keys()) urls.push(new URL(request.url).pathname);
          return urls;
        });
        assert.ok(cached.includes("/pwa/offline.html"));
        assert.equal(
          cached.some(p => p.startsWith("/api/") || ["/profile", "/wallet", "/app"].includes(p)),
          false
        );
        await context.close();
        const denied = await open(1, 390, "en", "dark", "metronic");
        limiter.reset();
        await denied.page.goto(base + "/app", { waitUntil: "networkidle0" });
        await ready(denied.page);
        const forbidden = await Promise.all([
          denied.page.waitForNavigation({ waitUntil: "networkidle0" }),
          denied.page.evaluate(() => App.navigate("/admin"))
        ]);
        assert.equal(forbidden[0].status(), 403);
        assert.equal(await denied.page.$("[data-admin-tabs]"), null);
        await denied.page.goto(base + "/app", { waitUntil: "networkidle0" });
        await ready(denied.page);
        await AuthSession.deleteMany({ user: users[1]._id });
        await Promise.all([
          denied.page.waitForNavigation({ waitUntil: "networkidle0" }),
          denied.page.evaluate(() => App.navigate("/wallet"))
        ]);
        assert.match(denied.page.url(), /\/auth\/login/);
        await denied.context.close();
        assert.deepEqual(errors, []);
        if (process.env.N7_EVIDENCE_DIR)
          await fs.writeFile(process.env.N7_EVIDENCE_DIR + "/matrix.json", JSON.stringify(evidence, null, 2));
        console.log("N7 matrix", {
          pairs: evidence.length,
          ajax: evidence.filter(row => row.navigation === "ajax").length,
          native: evidence.filter(row => row.navigation === "native").length,
          faults: ["scope", "network", "redirect", "slow"],
          cached
        });
      });
    } catch (error) {
      console.log("N7 diagnostic", error.stack);
      throw error;
    } finally {
      await browser?.close();
      await native.stop();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
      if (oldRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = oldRoot;
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
