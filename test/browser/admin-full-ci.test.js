const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Audit = require("../../models/AuditLog");
const services = require("../../services");
test(
  "Admin Full CI cold lazy load dispatches once through authenticated API and shows realtime steps/logs",
  { timeout: 90000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_admin_full_ci_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const updater = services.systemUpdates;
    const original = { status: updater.status, subscribe: updater.subscribe, ciTrigger: updater.ciTrigger };
    const oldUrl = process.env.APP_URL;
    let browser,
      calls = 0;
    const sha = "a".repeat(40);
    let state;
    updater.status = async () => state;
    updater.subscribe = async () => state;
    updater.ciTrigger = async () => {
      calls++;
      state.fullCi = { available: true, sha, runId: 12, attempt: 1, status: "requested" };
      return { started: true, fullCi: state.fullCi };
    };
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      const user = await User.create({
        name: "CI owner",
        username: "ci_owner",
        email: "ci@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const width of [390, 1280]) {
          require("../../middleware/rateLimit").reset();
          state = {
            available: true,
            current: { sha },
            latest: { sha },
            history: [],
            changes: [],
            versions: [],
            fullCi: { available: true, sha, status: "not_run" }
          };
          const context = await browser.createBrowserContext();
          const page = modalEditorInteractions(await context.newPage());
          const errors = [];
          page.on("pageerror", e => errors.push(e.message));
          await page.setViewport({ width, height: 844 });
          const session = await services.auth.createSession(user, { get: () => "CI browser fixture", ip: "127.0.0.1" });
          await page.setCookie(...(await sessionCookies(base, session.token)), {
            name: "lang",
            value: lang,
            url: base
          });
          await page.goto(base + "/admin?tab=updates", { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => App.socket?.connected && document.querySelector("[data-ci-jobs]"));
          assert.equal(
            await page.evaluate(() => typeof window.ensureRecentAdminAuth),
            "undefined",
            "cold updates must not eagerly load operations"
          );
          const before = calls;
          await page.evaluate(() => {
            const text = App.t("frontend.admin_updates.run_full_ci");
            const button = [...document.querySelectorAll("button")].find(b => b.textContent === text);
            button.click();
            button.click();
          });
          await page.waitForFunction(() => document.querySelector("[data-ci-live]")?.textContent);
          const deadline = Date.now() + 10000;
          while (calls === before && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
          assert.equal(calls, before + 1);
          assert.equal(await Audit.countDocuments({ action: "system.full_ci_request_confirmed" }), calls);
          const progress = {
            available: true,
            sha,
            runId: 12,
            attempt: 1,
            status: "in_progress",
            jobs: [
              {
                id: 100,
                name: "Full regression checks",
                steps: [
                  { number: 1, name: "Install dependencies", status: "completed", conclusion: "success" },
                  { number: 2, name: "Run full checks", status: "in_progress" }
                ]
              }
            ],
            live: { checks: "ok 1 - <img src=x onerror=window.injected=true>", receivedAt: new Date().toISOString() }
          };
          services.realtime.emitLocalAdmins("system:updates:meta", { fullCi: progress });
          await page.waitForFunction(() => document.querySelector("[data-ci-log]")?.textContent.includes("ok 1"));
          assert.equal(await page.$("[data-ci-log] img"), null);
          assert(
            await page.evaluate(() =>
              document
                .querySelector("[data-ci-jobs]")
                .textContent.includes(App.t("frontend.admin_updates.phase_checks"))
            )
          );
          assert.doesNotMatch(await page.$eval("[data-ci-jobs]", el => el.textContent), /\[object HTML/);
          assert.equal(await page.evaluate(() => window.injected), undefined);
          const row = await page.$("[data-ci-jobs] > div");
          services.realtime.emitLocalAdmins("system:updates:meta", {
            fullCi: { ...progress, live: { checks: "ok 1\nok 2", receivedAt: new Date().toISOString() } }
          });
          await page.waitForFunction(() => document.querySelector("[data-ci-log]")?.textContent.includes("ok 2"));
          assert(await row.evaluate(el => el.isConnected), "job rows persist across updates");
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          assert.deepEqual(errors, []);
          await context.close();
        }
    } finally {
      await browser?.close();
      Object.assign(updater, original);
      updater.close();
      services.realtime.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
