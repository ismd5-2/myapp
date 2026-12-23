"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const path = require("node:path");
const fs = require("node:fs");

test(
  "Admin API monitor Metronic view: realtime, responsive layout and endpoint controls",
  {
    timeout: 90000
  },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      const root = path.resolve(__dirname, "../..");
      await page.setRequestInterception(true);
      page.on("request", request => {
        const pathname = new URL(request.url()).pathname;
        if (pathname === "/")
          return void request.respond({ status: 200, contentType: "text/html", body: "<html></html>" });
        if (
          pathname === "/plugins/custom/datatables/datatables.bundle.js" ||
          pathname === "/plugins/custom/datatables/datatables.bundle.css"
        ) {
          return void request.respond({
            status: 200,
            contentType: pathname.endsWith(".js") ? "application/javascript" : "text/css",
            body: fs.readFileSync(path.join(root, "public", pathname))
          });
        }
        return void request.abort();
      });
      await page.goto("http://127.0.0.1:49359/");
      const translations = require("../../locales")("vi").api_monitor_ui;
      await page.evaluate(translations => {
        document.body.innerHTML = '<main id="panel"></main>';
        const handlers = {};
        window.__events = handlers;
        window.__writes = [];
        window.__watches = [];
        window.__copied = [];
        window.__pagers = [];
        window.__scrollProgress = 0;
        window.__overviewFetches = 0;
        window.__routes = Array.from({ length: 70 }, (_, i) => ({
          id: "GET /api/example/" + i,
          method: "GET",
          path: "/api/example/" + i,
          source: "core",
          protected: i === 0,
          enabled: true
        }));
        window.App = {
          t: key => translations[key.replace(/^api_monitor_ui\./, "")] || key,
          adminUI: { tableText: key => key },
          formatDateTime: value => String(value),
          toast: () => {},
          async copyText(value, options) {
            if (!options.isActive()) return false;
            window.__copied.push(typeof value === "function" ? value() : value);
            return true;
          },
          infiniteTable(options) {
            const pager = {
              threshold: options.threshold,
              destroyed: false,
              check() {
                if (!this.destroyed && window.__scrollProgress >= options.threshold && options.hasMore())
                  options.loadMore();
              },
              destroy() {
                this.destroyed = true;
              }
            };
            window.__pagers.push(pager);
            return pager;
          },
          socket: {
            connected: true,
            emit(name, value) {
              window.__watches.push({ name, value });
            },
            on(name, fn) {
              handlers[name] = fn;
            },
            off(name) {
              delete handlers[name];
            }
          },
          async request(url, options) {
            if (url.includes("/table-presentation?"))
              return { data: { mode: "page", pageSize: 10, batchSize: 10, preset: "basic", sizes: [10, 25, 50, 100] } };
            if (url.endsWith("/overview")) {
              window.__overviewFetches++;
              return {
                data: {
                  settings: { record: false },
                  stats: { active: 0 },
                  routes: window.__routes.map(r => ({ ...r }))
                }
              };
            }
            if (options?.method === "PATCH") {
              window.__writes.push({ url, body: options.body });
              return { data: options.body };
            }
            if (url.includes("/history")) return { data: { items: [], nextCursor: null } };
            throw new Error("unexpected request " + url);
          }
        };
      }, translations);
      await page.addScriptTag({ path: path.join(root, "public/plugins/global/plugins.bundle.js") });
      await page.evaluate(() => {
        window.Swal = {
          async fire() {
            return { isConfirmed: true };
          }
        };
      });
      await page.addScriptTag({ path: path.join(root, "public/js/ui-components.js") });
      await page.addScriptTag({ path: path.resolve(__dirname, "../../admin-assets/js/api-monitor.js") });
      for (const width of [320, 390, 1280]) {
        await page.setViewport({ width, height: 760 });
        const info = await page.evaluate(async () => {
          const panel = document.getElementById("panel");
          const cleanup = await window.renderApiMonitor(panel, true, true, () => true);
          window.__cleanup = cleanup;
          return {
            stats: panel.textContent.includes("API đang bật"),
            nav: Array.from(panel.querySelectorAll(".nav-link"), button => button.dataset.apiMonitorTab),
            switches: panel.querySelectorAll(".form-check-input").length
          };
        });
        assert.equal(info.stats, true);
        assert.deepEqual(info.nav, ["live", "history", "routes", "management", "journey"]);
        assert.equal(info.switches, 1);
        await page.evaluate(() => window.__cleanup());
        assert.equal(await page.evaluate(() => Object.keys(window.__events).length), 0, "socket cleanup");
        assert.deepEqual(await page.evaluate(() => window.__watches.slice(-2).map(e => e.value)), [true, false]);
      }
      await page.evaluate(async () => {
        const panel = document.getElementById("panel");
        window.__cleanup = await renderApiMonitor(panel, true, true, () => true);
        window.__events["api-monitor:start"]({ requestId: "abc", method: "GET", route: "/api/demo" });
        window.__events["api-monitor:finish"]({
          requestId: "abc",
          at: "2026-10-31T00:00:00Z",
          method: "GET",
          route: "/api/demo",
          url: "https://example.invalid/api/demo",
          statusCode: 200,
          success: true,
          durationMs: 22,
          source: { origin: "https://example.invalid" },
          actor: { id: "user001", name: "Test" },
          ip: "192.0.2.1",
          response: { data: { token: "visible-token" } }
        });
      });
      await page.waitForSelector('#panel tr[data-api-monitor-event="abc"]');
      assert.match(await page.$eval("#panel", el => el.textContent), /192\.0\.2\.1/);
      await page.evaluate(() => {
        const opened = document.querySelector('#panel tr[data-api-monitor-event="abc"] details');
        if (opened.open) throw Error("details should start collapsed");
        opened.querySelector("[data-api-monitor-copy]").click();
        if (opened.open) throw Error("copy must not toggle details");
        opened.open = true;
        window.__expandedDetails = opened;
      });
      const copied = await page.evaluate(() => window.__copied[0]);
      assert.deepEqual(
        JSON.parse(copied).response,
        { data: { token: "visible-token" } },
        "copy actual authorized JSON values"
      );
      // A live update moves the open record to page 3 and retains its expanded details.
      await page.evaluate(() => {
        for (let i = 0; i < 25; i++)
          window.__events["api-monitor:finish"]({
            requestId: "new-" + i,
            method: "GET",
            route: "/api/new/" + i,
            statusCode: 200,
            success: true,
            at: "2026-10-31T00:00:01Z",
            response: { data: {} }
          });
      });
      const liveFooter = '[data-table-id="admin.api-live"]';
      await page.waitForFunction(() => document.querySelector("#panel tbody tr")?.dataset.apiMonitorEvent === "new-24");
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 10);
      await page.$eval(liveFooter + ' input[type="number"]', input => {
        input.value = "3";
        input.form.requestSubmit();
      });
      await page.waitForSelector('#panel tr[data-api-monitor-event="abc"]');
      assert.equal(
        await page.$eval('#panel tr[data-api-monitor-event="abc"] details', details => {
          return details === window.__expandedDetails && details.open;
        }),
        true
      );

      await page.evaluate(() => {
        const tabs = [...document.querySelectorAll("#panel .nav-link")];
        tabs.find(el => el.textContent.includes("Danh mục API")).click();
      });
      const routeRows = "#panel [data-api-route-id]";
      const footer = '[data-table-id="admin.api-catalog"]';
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, {}, routeRows);
      await page.$eval(footer + ' input[type="number"]', input => {
        input.value = "2";
        input.form.requestSubmit();
      });
      await page.waitForFunction(
        sel => document.querySelector(sel)?.dataset.apiRouteId === "GET /api/example/10",
        {},
        routeRows
      );
      await page.evaluate(() => {
        const inputs = [...document.querySelectorAll("#panel tbody input[type=checkbox]")];
        inputs[1].click();
      });
      await page.waitForFunction(() => window.__writes.length > 0);
      const writes = await page.evaluate(() => window.__writes);
      assert.equal(writes[0].body.enabled, false);
      assert.match(writes[0].body.id, /^GET \/api\/example\//);
      assert.equal(
        await page.$$eval("#panel tbody tr", rows => rows.length),
        10,
        "toggle must keep the current page size"
      );
      // A new addon updates the catalogue while the search and numbered page remain mounted.
      const search = '#panel input[aria-label="Tìm theo method hoặc URL"]';
      await page.evaluate(selector => {
        window.__searchBefore = document.querySelector(selector);
        window.__routes.push({
          id: "POST /api/addons/new-addon/run",
          method: "POST",
          path: "/api/addons/new-addon/run",
          source: "addon",
          version: "1.2.3",
          enabled: true,
          protected: false
        });
        window.__events["api-monitor:catalog"]({ reason: "addons" });
      }, search);
      await page.waitForFunction(sel => document.querySelector(sel + ' input[type="number"]').max === "8", {}, footer);
      assert.equal(await page.$eval(search, el => window.__searchBefore === el), true);
      await page.evaluate(() => (window.__firstRow = document.querySelector("#panel tbody tr")));
      // Changes to a switch on another Admin client update the existing DOM state.
      await page.evaluate(() => {
        window.__routes[11].enabled = false;
        window.__events["api-monitor:config"]({ disabled: [window.__routes[11].id] });
      });
      await page.waitForFunction(() => {
        const row = [...document.querySelectorAll("#panel tbody tr")].find(
          el => el.dataset.apiRouteId === "GET /api/example/11"
        );
        return row && row.querySelector("input").checked === false;
      });
      assert.equal(await page.evaluate(() => window.__firstRow === document.querySelector("#panel tbody tr")), true);
      // Search all routes, including those not rendered by infinite scrolling.
      await page.evaluate(() => {
        const search = document.querySelector('#panel input[aria-label="Tìm theo method hoặc URL"]');
        window.__scrollProgress = 0;
        search.value = "EXAMPLE/69";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 1, {}, routeRows);
      assert.match(await page.$eval(routeRows, el => el.textContent), /example\/69/);
      await page.evaluate(() => {
        window.__routes.push({
          id: "GET /api/example/690",
          method: "GET",
          path: "/api/example/690",
          source: "core",
          enabled: true,
          protected: false
        });
        window.__events["api-monitor:catalog"]({ reason: "routes" });
      });
      await page.waitForFunction(() => document.querySelectorAll("#panel tbody tr").length === 2);
      assert.equal(await page.$eval('#panel input[aria-label="Tìm theo method hoặc URL"]', e => e.value), "EXAMPLE/69");
      await page.evaluate(() => {
        window.__routes = window.__routes.filter(r => r.id !== "GET /api/example/69");
        window.__events["api-monitor:catalog"]({ reason: "addon_removed" });
      });
      await page.waitForFunction(() => document.querySelectorAll("#panel tbody tr").length === 1);
      assert.match(await page.$eval("#panel tbody tr", e => e.textContent), /example\/690/);
      // First-party routes from deployment are discovered on reconnect.
      await page.evaluate(() => {
        window.__fetchesBeforeReconnect = window.__overviewFetches;
        window.__routes.push({
          id: "GET /api/example/691",
          method: "GET",
          path: "/api/example/691",
          source: "core",
          enabled: true,
          protected: false
        });
        window.__events.connect();
      });
      await page.waitForFunction(() => document.querySelectorAll("#panel tbody tr").length === 2);
      assert.equal(await page.evaluate(() => window.__overviewFetches > window.__fetchesBeforeReconnect), true);
      assert.equal(await page.$eval('#panel input[aria-label="Tìm theo method hoặc URL"]', e => e.value), "EXAMPLE/69");
      await page.evaluate(() => {
        const search = document.querySelector('#panel input[aria-label="Tìm theo method hoặc URL"]');
        search.value = "no-matching-endpoint";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 0, {}, routeRows);
      await page.evaluate(() => {
        const search = document.querySelector('#panel input[aria-label="Tìm theo method hoặc URL"]');
        search.value = "";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, {}, routeRows);
      await page.evaluate(() => window.__cleanup());
      assert.equal(await page.$(footer), null);
    } finally {
      await browser.close();
    }
  }
);

test(
  "User journey via real login, profile, session, File Manager, incident recovery and Admin UI",
  { skip: !process.env.JOURNEY_TEST_MONGO_URI, timeout: 300000 },
  async t => {
    const fsp = require("node:fs/promises"),
      os = require("node:os");
    const { randomUUID } = require("node:crypto"),
      bcrypt = require("bcrypt");
    const mongoose = require("mongoose");
    const { httpClient, sessionCookies } = require("../helpers/core-client");
    const uri = process.env.JOURNEY_TEST_MONGO_URI;
    if (
      uri &&
      (uri !== process.env.MONGO_URI ||
        process.env.NODE_ENV !== "test" ||
        !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_journey_test$/.test(uri))
    )
      throw new Error("isolated_test_database_required");
    const route = "/api/admin/core/api-monitor/journey";

    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "journey-"));
    const previous = process.env.ADDON_ROOT;
    process.env.ADDON_ROOT = tmp;
    const services = require("../../services"),
      manager = require("../../services/addons/manager"),
      native = require("../../services/addons/native");
    const User = require("../../models/User"),
      Incident = require("../../models/Incident");
    const journey = require("../../services/userJourney");
    let server, browser;
    try {
      await mongoose.connect(uri);
      assert.equal(await User.countDocuments(), 0, "run in an empty disposable database");
      await services.config.setMany(
        ["setup_completed", "analytics_enabled", "single_login_session", "login_captcha_enabled"].map(key => ({
          key,
          value: key === "setup_completed",
          type: "boolean"
        }))
      );
      const password = randomUUID();
      const user = await User.create({
        name: "Journey fixture",
        username: "journey_probe",
        email: "journey_probe@example.invalid",
        passwordHash: await bcrypt.hash(password, 8),
        role: "user",
        emailVerification: { verified: true },
        settings: { loginAlerts: false }
      });
      const admin = await User.create({
        name: "Monitor fixture",
        username: "journey_admin",
        email: "journey_admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const zip = await require("../../services/addons/example")("file-manager");
      const checked = await require("../../services/addons/package").inspect(zip);
      await manager.install({ archive: zip.toString("base64"), digest: checked.digest }, admin._id);
      await manager.enabled("file-manager", true);
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const port = server.address().port,
        base = "http://localhost:" + port;
      process.env.APP_URL = base;
      await services.config.set("site_url", base, "string", "", true);
      services.realtime.init(server);
      const session = actor =>
        services.auth.createSession(
          actor,
          { get: () => "Journey fixture", ip: "127.0.0.1" },
          { credentialVerified: true }
        );
      const token = (await session(admin)).token;
      const { request } = await httpClient(base, token),
        member = await httpClient(base, (await session(user)).token);
      assert.equal((await fetch(base + route)).status, 401);
      assert.equal((await member.request(route)).status, 403);
      assert.equal((await member.request(route + "/run", "POST", {})).status, 403);
      const before = await request(route);
      assert.equal(before.status, 200);
      assert.deepEqual(before.payload.data.history, []);
      assert.equal(before.payload.data.enabled, false);
      const light = await request(route + "/run", "POST", {});
      assert.equal(light.status, 200, JSON.stringify(light.payload));
      assert.deepEqual(
        light.payload.data.history[0].steps.map(x => [x.name, x.code]),
        [
          ["page", null],
          ["api", null]
        ]
      );
      process.env.JOURNEY_TEST_PASSWORD = password;
      const original = global.fetch;
      let fault = "";
      t.mock.method(global, "fetch", async (url, options) => {
        if (options?.headers?.["user-agent"] === "JourneyMonitorBot/1.0") {
          const name = new URL(url).pathname;
          if (fault === "429" && name === "/api/auth/me") return new Response("busy", { status: 429 });
          if (fault === "503" && name.endsWith("/download")) return new Response("unavailable", { status: 503 });
          if (fault === "unsafe" && name.endsWith("/files") && new URL(url).searchParams.has("q")) {
            const data = await (await original(url, options)).json();
            data.data.items[0].uploadKey = "a-different-run";
            return Response.json(data);
          }
          if (fault === "network" && name === "/profile") throw new TypeError("secret URL");
          if (fault === "corrupt" && name.endsWith("/download")) return new Response("changed");
          if (fault === "delete" && options.method === "DELETE") throw new TypeError("offline");
          if (fault === "delayed" && name.endsWith("/files") && new URL(url).searchParams.has("q"))
            return Response.json({ data: { items: [], total: 0 } });
          if ((fault === "lost" || fault === "delayed") && name.endsWith("/upload")) {
            const r = await original(url, options);
            await r.arrayBuffer();
            throw new TypeError("response lost");
          }
        }
        return original(url, options);
      });
      const run = async (type = "") => {
        require("../../middleware/rateLimit").reset();
        fault = type;
        const state = await journey.run(port);
        assert.doesNotMatch(JSON.stringify(state), /journey_probe|secret URL|auth_token|csrf_token/);
        assert.ok(!JSON.stringify(state).includes(password));
        return state.history[0];
      };
      const ok = await run();
      assert.equal(ok.failed, null, JSON.stringify(ok.steps));
      assert.deepEqual(
        ok.steps.map(x => x.name),
        ["login", "page", "api", "upload", "download", "verify", "cleanup", "logout"]
      );
      const model = mongoose.model("file-manager:ManagedFile");
      assert.equal(await model.countDocuments(), 0);
      for (const [type, name, code] of [
        ["429", "api", "HTTP_429"],
        ["429", "api", "HTTP_429"],
        ["503", "download", "HTTP_503"],
        ["network", "page", "NETWORK"],
        ["corrupt", "verify", "CONTENT_MISMATCH"],
        ["lost", "upload", "NETWORK"]
      ]) {
        const failed = await run(type);
        assert.equal(failed.failed, name, JSON.stringify(failed.steps));
        assert.equal(failed.steps.find(s => s.name === name).code, code);
        assert.equal(failed.incidentSyncFailed, undefined);
        assert.equal(await model.countDocuments(), 0);
      }
      const selector = { module: "user-journey", host: "journey-test" };
      const repeated = await Incident.find({ ...selector, code: "HTTP_429" }).lean();
      assert.equal(repeated.length, 1);
      assert.equal(repeated[0].count, 2);
      assert.equal(repeated[0].status, "open");
      await Incident.updateOne({ _id: repeated[0]._id }, { $set: { status: "investigating" } });
      const delayed = await run("delayed");
      assert.equal(delayed.failed, "upload");
      assert.equal(delayed.steps.find(s => s.name === "cleanup").code, "CLEANUP_PENDING");
      assert.equal((await journey.snapshot()).pendingCleanup, true);
      assert.equal((await run()).recovered, true);
      assert.equal(await model.countDocuments(), 0);
      const unsafe = await run("unsafe");
      assert.equal(unsafe.steps.find(s => s.name === "cleanup").code, "CLEANUP_UNSAFE");
      assert.equal(await model.countDocuments(), 1);
      assert.equal((await run()).recovered, true);
      assert.equal(await model.countDocuments(), 0);
      const dirty = await run("delete");
      assert.equal(dirty.failed, "cleanup");
      assert.equal((await journey.snapshot()).pendingCleanup, true);
      assert.equal(await model.countDocuments(), 1);
      const recovered = await run();
      assert.equal(recovered.recovered, true);
      assert.equal(recovered.failed, null);
      assert.equal((await journey.snapshot()).pendingCleanup, false);
      assert.equal(await model.countDocuments(), 0);
      assert.equal(await Incident.countDocuments({ ...selector, status: "open" }), 0);
      assert.equal(await Incident.countDocuments({ ...selector, status: "investigating" }), 1);
      const enabled = await request(route + "/schedule", "PATCH", { mode: "test", enabled: true, revision: 0 });
      assert.equal(enabled.status, 200);
      await assert.rejects(journey.schedule({ mode: "test", enabled: false, revision: 0 }), { statusCode: 409 });
      await require("../../models/JourneyState").updateOne({ _id: "test" }, { $unset: { slot: 1 } });
      require("../../middleware/rateLimit").reset();
      const race = await Promise.all([journey.run(port, true), journey.run(port, true)]);
      assert.equal(race.filter(Boolean).length, 1);
      assert.equal(race.find(Boolean).history[0].failed, null);
      assert.equal((await journey.schedule({ mode: "test", enabled: false, revision: 1 })).enabled, false);
      assert.equal(await journey.run(port, true), undefined);
      const cookies = await sessionCookies(base, token);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: [
          "--disable-gpu",
          "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
          "--disable-dev-shm-usage",
          "--no-sandbox"
        ]
      });
      const errors = [];
      const panel = "[data-journey]",
        tab = '[data-api-monitor-tab="journey"]';
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            await page.setViewport({ width, height: 900 });
            page.on("pageerror", e => errors.push(e.message));
            await context.setCookie(...cookies, { name: "lang", value: lang, url: base });
            let failOnce = false,
              reads = 0;
            await page.setRequestInterception(true);
            page.on("request", r => {
              if (new URL(r.url()).pathname === route) {
                reads++;
                if (failOnce) {
                  failOnce = false;
                  return r.abort();
                }
              }
              return r.continue();
            });
            await page.goto(base + "/admin?tab=core&coreTab=apiMonitor&lang=" + lang, {
              waitUntil: "domcontentloaded"
            });
            await page.waitForSelector(tab, { visible: true });
            assert.equal(reads, 0);
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            await page.waitForFunction(
              sel => {
                const button = document.querySelector(sel);
                button?.scrollIntoView({ block: "center", inline: "center" });
                const rect = button?.getBoundingClientRect();
                return (
                  rect && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
                );
              },
              { timeout: 9000 },
              tab
            );
            await page.click(tab);
            await page
              .waitForSelector('[data-journey-step="verify"]', { visible: true, timeout: 12000 })
              .catch(async e => {
                console.log(
                  "journey view",
                  lang,
                  width,
                  theme,
                  reads,
                  errors,
                  await page.evaluate(() => document.querySelector("[data-api-monitor]")?.innerText.slice(0, 450))
                );
                throw e;
              });
            const view = await page.$eval(panel, box => ({
              title: box.querySelector("h3").textContent,
              text: box.innerText,
              overflow: box.scrollWidth - box.clientWidth,
              first: box.querySelector("details").querySelectorAll("li").length,
              count: box.querySelectorAll("details").length
            }));
            assert.equal(view.title, lang === "vi" ? "Hành trình người dùng" : "User journey");
            assert.ok(view.overflow <= 1, JSON.stringify({ width, lang, theme, overflow: view.overflow }));
            assert.doesNotMatch(view.text, /api_monitor_ui\.|undefined|NaN|journey_probe/);
            assert.equal(view.first, 8);
            if (width === 320) {
              failOnce = true;
              await page.click(panel + " button");
              await page.waitForFunction(() =>
                document.querySelector("[data-journey]").innerText.includes(App.t("api_monitor_ui.journey_unavailable"))
              );
              await page.click(panel + " button");
              await page.waitForSelector('[data-journey-step="verify"]', { visible: true });
            }
            if (width === 1280 && lang === "vi" && theme === "light") {
              const done = page.waitForResponse(
                r => r.url().endsWith("/journey/run") && r.request().method() === "POST",
                { timeout: 13000 }
              );
              await page.click("[data-journey-run]");
              assert.equal((await done).status(), 200);
              await page.waitForFunction(
                n => document.querySelectorAll("[data-journey-id]").length === n + 1,
                {},
                view.count
              );
              assert.equal(await model.countDocuments(), 0);
              for (const enabled of [true, false]) {
                const saved = page.waitForResponse(
                  r => r.url().endsWith("/journey/schedule") && r.request().method() === "PATCH",
                  { timeout: 10000 }
                );
                await page.waitForSelector("[data-journey-schedule]:not(:disabled)");
                await page.click("[data-journey-schedule]");
                await page.waitForSelector(".swal2-confirm", { visible: true });
                await page.click(".swal2-confirm");
                assert.equal((await saved).status(), 200);
                assert.equal((await journey.snapshot()).enabled, enabled);
                await page.waitForSelector(".swal2-confirm", { hidden: true });
              }
            }
            await context.close();
          }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await native.stop();
      if (services.realtime.io) await new Promise(r => services.realtime.io.close(r));
      if (server?.listening) await new Promise(r => server.close(r));
      await mongoose.disconnect();
      delete process.env.JOURNEY_TEST_PASSWORD;
      if (previous === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous;
      await fsp.rm(tmp, { recursive: true, force: true });
    }
  }
);
