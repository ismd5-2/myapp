const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

test(
  "Repair Center clears old target actions and refreshes a remote command without replay",
  { skip: !process.env.PASSKEY_BROWSER_BIN, timeout: 30000 },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      await page.setContent("<main></main>");
      await page.addScriptTag({ path: path.resolve(__dirname, "../../admin-assets/js/repair-center.js") });
      await page.evaluate(() => {
        const sha = "a".repeat(40);
        const runId = "b".repeat(24);
        const catalog = host => ({
          host,
          items: [{ id: "config_repair", risk: "low", diagnosis: "attention", before: { host } }]
        });
        const commands = [];
        const toasts = [];
        window.fixture = { commands, toasts, ready: false };
        window.bootstrap = { Tab: { getOrCreateInstance: () => ({ show() {} }) } };
        window.App = {
          t: key => key,
          confirm: async () => true,
          toast: message => toasts.push(message),
          ui: {
            dataTable: () => ({
              ready: Promise.resolve(),
              reload: async () => {},
              refresh: async () => {},
              destroy() {}
            })
          },
          request: async (url, options) => {
            if (url === "/api/admin/repair-dispatch/targets")
              return {
                data: {
                  items: [
                    { id: "local", label: "local", sourceSha: sha, local: true },
                    { id: "remote", label: "remote", sourceSha: sha }
                  ]
                }
              };
            if (url === "/api/admin/core/repair") return { data: catalog("local") };
            if (url.endsWith("/state")) return { data: { active: [], recent: [] } };
            if (url.endsWith("/runs/" + runId))
              return { data: { id: runId, tool: "config_repair", host: "remote", status: "queued" } };
            if (url === "/api/admin/repair-dispatch") {
              const command = options.body;
              commands.push(command);
              if (command.action === "catalog") return { data: { id: "remote-command", status: "queued" } };
              if (command.action === "preview")
                return {
                  data: {
                    status: "completed",
                    result: {
                      id: runId,
                      tool: command.tool,
                      host: "remote",
                      sourceSha: sha,
                      blockers: [],
                      expiresAt: new Date(Date.now() + 60000).toISOString()
                    }
                  }
                };
              if (command.action === "execute") return { data: { status: "completed", result: { id: runId } } };
            }
            if (url.endsWith("/remote-command"))
              return {
                data: {
                  id: "remote-command",
                  status: window.fixture.ready ? "completed" : "running",
                  result: catalog("remote")
                }
              };
            throw new Error("Unexpected request " + url);
          }
        };
        window.renderRepairCenter(document.querySelector("main"), {
          has: () => true,
          fmt: () => "fixture time",
          alive: () => true
        });
      });
      const preview = '[data-repair-preview="config_repair"]';
      await page.waitForSelector(preview);
      await page.waitForSelector('option[value="remote"]');
      await page.select("select", "remote");
      assert.equal(await page.$(preview), null, "the old catalog is unavailable while the target scans");
      await page.waitForFunction(() =>
        document.querySelector('[role="status"]').textContent.includes("remote-command")
      );
      await page.click("[data-repair-rescan]");
      await page.evaluate(() => (window.fixture.ready = true));
      await page.click("[data-repair-refresh]");
      await page.waitForSelector(preview);
      await page.click(preview);
      await page.waitForSelector("[data-repair-execute]");
      assert.match(await page.$eval("[data-repair-detail]", el => el.textContent), /remote/);
      await page.click("[data-repair-execute]");
      await page.waitForFunction(() => window.fixture.commands.length === 3);
      const commands = await page.evaluate(() => window.fixture.commands);
      assert.deepEqual(
        commands.map(command => command.action),
        ["catalog", "preview", "execute"]
      );
      assert.ok(commands.every(command => command.target === "remote"));
      assert.equal(commands[2].confirmed, true);
      await page.waitForFunction(() =>
        document.querySelector("[data-repair-detail]").textContent.includes("repair_center.queued")
      );
      assert.deepEqual(await page.evaluate(() => window.fixture.toasts), ["repair_center.accepted"]);
    } finally {
      await browser.close();
    }
  }
);

test(
  "Repair Center real preview/run/history works in vi/en light/dark 320/390/1280 with safe teardown",
  { skip: !process.env.REPAIR_MONGO_URI, timeout: 360000 },
  async () => {
    const mongoose = require("mongoose");
    const services = require("../../services");
    const center = require("../../services/repairCenter");
    const User = require("../../models/User");
    const Config = require("../../models/Config");
    const Run = require("../../models/RepairRun");
    const createApp = require("../../app");
    const { sessionCookies } = require("../helpers/core-client");
    const { modalEditorInteractions } = require("../helpers/modal-editors");
    assert.match(process.env.REPAIR_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37089\/app_ci$/);
    await mongoose.connect(process.env.REPAIR_MONGO_URI, { dbName: "app_ci_repair_browser", autoIndex: false });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const releaseSha = process.env.RELEASE_SHA;
    process.env.RELEASE_SHA ||= "a".repeat(40);
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const actor = await User.create({
        name: "Repair Browser",
        email: "repair-browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        emailVerification: { verified: true },
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(actor, {
        ip: "127.0.0.1",
        get: () => "repair browser fixture"
      });
      await require("../../migrations/20261112_003_repair_center").up({ db: mongoose.connection.db });
      await Run.insertMany(
        Array.from({ length: 15 }, () => ({
          tool: "config_repair",
          actor: actor._id,
          status: "success",
          expiresAt: new Date(),
          result: { note: "<img src=x onerror=attack()>" }
        }))
      );
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const width of [320, 390, 1280])
          for (const theme of ["light", "dark"]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext();
            const page = modalEditorInteractions(await context.newPage());
            const errors = [];
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 900 });
            await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            await Config.collection.updateOne(
              { key: "browser_fixture_secret" },
              { $set: { key: "browser_fixture_secret", type: "string", value: "fixture-only", public: true } },
              { upsert: true }
            );
            await page.goto(base + "/admin?tab=core&coreTab=repair&repairTool=config_repair", {
              waitUntil: "domcontentloaded"
            });
            await page.waitForSelector('[data-repair-preview="config_repair"]', { timeout: 45000 });
            if (lang === "vi" && width === 1280 && theme === "light") {
              const policy = require("../../models/IncidentPolicy");
              await page.click("#repair-tab-overview");
              await page.waitForSelector('[data-repair-rule="redis_reconnect"]', { visible: true });
              assert.equal(await policy.countDocuments(), 0, "viewing the policy does not create it");
              await page.locator('[data-repair-rule="redis_reconnect"]').click();
              await page.locator("[data-repair-save]").click();
              await page.locator(".swal2-confirm").click();
              await page.waitForSelector(".repair-save[hidden]");
              const saved = await policy.findById("global").lean();
              assert.equal(saved.rules.redis_reconnect, false);
              assert.equal(saved.revision, 1);
              await page.waitForFunction(
                () => !document.querySelector('[data-repair-rule="redis_reconnect"]').disabled
              );
              await page.locator('[data-repair-filter="attention"]').click();
              await page.waitForFunction(
                () => getComputedStyle(document.querySelector("#repair-pane-tools")).opacity === "1"
              );
              assert.equal(await page.$eval("[data-repair-diagnosis]", el => el.value), "attention");
              await page.locator("[data-repair-search]").fill("bao ve cau hinh");
              assert.deepEqual(
                await page.$$eval("[data-repair-tool]:not([hidden])", cards => cards.map(el => el.dataset.repairTool)),
                ["config_repair"]
              );
              await page.locator("[data-repair-rescan]").click();
              await page.waitForSelector('[data-repair-preview="config_repair"]', { visible: true });
              assert.equal(await page.$eval("[data-repair-search]", el => el.value), "bao ve cau hinh");
            }
            const preview = page.waitForResponse(
              response =>
                response.url().endsWith("/api/admin/core/repair/config_repair/preview") &&
                response.request().method() === "POST"
            );
            await page.$eval('[data-repair-preview="config_repair"]', button => button.click());
            const response = await preview;
            const result = await response.json();
            assert.equal(response.status(), 201, result.message);
            assert.deepEqual(result.data.blockers, []);
            await page.waitForSelector("[data-repair-execute]");
            assert.match(await page.$eval(".repair-expiry", el => el.textContent), /^\d+:\d{2}$/);
            const runId = await page.$eval("[data-repair-execute]", el => el.dataset.repairExecute);
            await page.click("[data-repair-execute]");
            await page.waitForSelector(".swal2-cancel");
            await page.click(".swal2-cancel");
            await page.waitForSelector(".swal2-popup", { hidden: true });
            assert.equal((await Run.findById(runId)).status, "preview", "cancel does not execute");
            await page.click("[data-repair-execute]");
            await page.waitForSelector(".swal2-confirm");
            await page.click(".swal2-confirm");
            await page.waitForFunction(
              () =>
                document
                  .querySelector("[data-repair-detail]")
                  ?.innerText.includes(window.App.t("repair_center.success")),
              { timeout: 30000 }
            );
            assert.equal((await Run.findById(runId)).status, "success");
            assert.equal((await Config.findOne({ key: "browser_fixture_secret" })).public, false);
            await page.click('[data-bs-target="#repair-pane-history"]');
            await page.waitForSelector("#repair-pane-history tbody tr");
            await page.evaluate(() => {
              document.querySelector("#repair-pane-history").scrollIntoView();
              window.scrollTo(0, document.body.scrollHeight);
            });
            await page.waitForFunction(() => document.querySelectorAll("#repair-pane-history tbody tr").length >= 10);
            assert.equal(await page.$eval("[data-repair-center]", el => !!el.querySelector('img[src="x"]')), false);
            assert.doesNotMatch(await page.$eval("[data-repair-center]", el => el.innerText), /repair_center\./);
            assert.ok(await page.$eval("html", el => el.scrollWidth <= innerWidth + 1), "no page horizontal overflow");
            assert.deepEqual(errors, []);
            await page.click('[data-bs-target="#repair-pane-tools"]');
            await page.waitForFunction(
              () => getComputedStyle(document.querySelector("#repair-pane-tools")).opacity === "1"
            );
            await page.screenshot({
              path: "/tmp/repair-center-" + lang + "-" + width + "-" + theme + ".png",
              fullPage: true
            });
            // Aborted initial read may never install a late listener or paint after navigation.
            await page.evaluate(() => App.navigate("/admin?tab=core&coreTab=modules"));
            await page.waitForFunction(() => !document.querySelector("[data-repair-center]"));
            assert.equal(await page.evaluate(() => (App.socket?.listeners("repair:changed") || []).length), 0);
            await context.close();
          }
    } finally {
      if (releaseSha === undefined) delete process.env.RELEASE_SHA;
      else process.env.RELEASE_SHA = releaseSha;
      await browser?.close();
      await center.close();
      await services.systemTasks.stop();
      await services.realtime.close();
      await services.realtimeCluster.stop();
      await services.cache.stop();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
    }
  }
);

test(
  "Repair Center scopes automatic results and preserves policy drafts until confirmed or reloaded",
  { skip: !process.env.PASSKEY_BROWSER_BIN, timeout: 30000 },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      await page.setContent("<main></main>");
      await page.addScriptTag({ path: path.resolve(__dirname, "../../admin-assets/js/repair-recovery.js") });
      await page.evaluate(() => {
        const root = document.querySelector("main");
        const automatic = { enabled: false, items: [] };
        const policy = {
          paused: true,
          revision: 4,
          rules: { config_rebuild: false },
          definitions: [
            { id: "redis_reconnect", module: "cache", auto: true },
            { id: "config_rebuild", module: "config", auto: true },
            { id: "permissions_rebuild", module: "permissions", auto: true },
            { id: "disk_cleanup", module: "disk", auto: false }
          ]
        };
        const el = (tag, text = "", className = "") =>
          Object.assign(document.createElement(tag), { textContent: text, className });
        const fixture = (window.fixture = {
          policy,
          automatic,
          confirmed: false,
          calls: [],
          writes: [],
          mount(grants) {
            root.replaceChildren();
            fixture.render = window.mountRepairRecovery(root, {
              el,
              t: key => key,
              icon: () => el("i"),
              button: (text, action) => Object.assign(el("button", text), { onclick: action }),
              has: grant => grants.includes(grant),
              valid: () => true,
              refresh: () => fixture.render(fixture)
            });
            fixture.render(fixture);
          }
        });
        window.App = {
          t: key => key,
          ensureRecentAuth: async () => {
            fixture.calls.push("auth");
            return true;
          },
          confirm: async () => {
            fixture.calls.push("confirm");
            return fixture.confirmed;
          },
          toast: message => fixture.calls.push(message),
          request: async (url, opts) => {
            if (url === "/api/admin/core/incidents/statistics") {
              const outcomes = [true, true, false].map((automatic, i) => ({
                _id: { automatic, status: "succeeded" },
                count: [2, 3, 50][i]
              }));
              return { data: { outcomes } };
            }
            fixture.writes.push({ url, method: opts.method, body: structuredClone(opts.body) });
            fixture.policy = { ...fixture.policy, ...opts.body, revision: fixture.policy.revision + 1 };
            return { data: fixture.policy };
          }
        };
        fixture.mount(["incidents.read", "repair.write"]);
      });
      const mode = () => page.$eval(".repair-mode", el => el.textContent);
      assert.equal(await mode(), "auto_disabled");
      assert.equal(await page.$("[data-repair-rule]"), null);
      await page.click(".repair-more details:last-child summary");
      await page.waitForFunction(() => document.querySelector(".repair-more").innerText.includes("attempt_succeeded"));
      assert.equal(await page.$eval(".repair-more span", el => el.textContent), "incidents_v2.attempt_succeeded · 5");

      await page.evaluate(() => {
        fixture.automatic.enabled = true;
        fixture.mount(["incidents.read", "incidents.write", "repair.write"]);
      });
      assert.equal(await mode(), "auto_paused");
      const globalRule = '[data-repair-rule="global"]',
        redisRule = '[data-repair-rule="redis_reconnect"]';
      const save = () => page.click("[data-repair-save]");
      await page.click(globalRule);
      await page.click(redisRule);
      await page.evaluate(() => fixture.render(fixture));
      assert.equal(await page.$eval(redisRule, el => el.checked), false);
      await save();
      assert.deepEqual(await page.evaluate(() => fixture.calls), ["auth", "confirm"]);
      assert.deepEqual(await page.evaluate(() => fixture.writes), []);
      await page.evaluate(() => (fixture.confirmed = true));
      await save();
      assert.deepEqual(await page.evaluate(() => fixture.writes), [
        {
          url: "/api/admin/core/incidents/policies",
          method: "PATCH",
          body: {
            paused: false,
            revision: 4,
            rules: { redis_reconnect: false, config_rebuild: false, permissions_rebuild: true }
          }
        }
      ]);
      assert.equal(await mode(), "auto_enabled");
      await page.click(redisRule);
      await page.evaluate(() => {
        fixture.policy = { ...fixture.policy, revision: 6 };
        fixture.render(fixture);
      });
      assert.equal(await page.$eval(redisRule, el => el.disabled && el.checked), true);
      assert.equal(await page.$eval("[data-repair-save]", el => el.hidden), true);
      await page.click(".repair-save button:not([data-repair-save])");
      assert.equal(await page.$eval(redisRule, el => el.disabled || el.checked), false);
      assert.equal(await page.evaluate(() => fixture.writes.length), 1);
    } finally {
      await browser.close();
    }
  }
);
