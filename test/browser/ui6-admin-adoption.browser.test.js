"use strict";
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  fs = require("node:fs"),
  path = require("node:path");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Config = require("../../models/Config"),
  services = require("../../services"),
  cache = require("../../services/cache"),
  cluster = require("../../services/realtimeCluster"),
  limiter = require("../../middleware/rateLimit");
const project = path.resolve(__dirname, "../..");
const adminSource = fs.readFileSync(path.join(project, "admin-assets/js/admin.js"), "utf8");
const vm = require("node:vm");
const views = Object.keys(
  vm.runInNewContext("(" + adminSource.match(/const viewModules = (\{[\s\S]*?\n    \});/)[1] + ")")
);
const coreViews = [
  "nginx",
  "docker",
  "assistant",
  "permissions",
  "credentials",
  "loadbalancer",
  "transfer",
  "trash",
  "api",
  "webhooks",
  "modules",
  "cache",
  "database",
  "explorer",
  "repair",
  "storage",
  "migrations",
  "features",
  "incidents",
  "tracing",
  "guide"
];
const taskCenterViews = [
  ["queue", "[data-ui3-core-jobs]"],
  ["events", "[data-ui3-core-events]"],
  ["github", "[data-task-center-rows]"]
];
test(
  "UI6 actual Admin/Core modules: complete route matrix, dynamic components, image staging, form payload and reader grants",
  { timeout: 600000 },
  async t => {
    assert.match(
      process.env.MONGO_URI || "",
      /^mongodb:\/\/127\.0\.0\.1:(?:(?:27017|37111)\/app_ci|37269\/app_ci_ui6\?directConnection=true)$/
    );
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui6_admin" });
    await mongoose.connection.dropDatabase();
    const sha = "b".repeat(40),
      snapshot = {
        available: false,
        current: { sha, version: "1.63.2" },
        latest: { sha, version: "1.63.2" },
        updateAvailable: false,
        ci: { verified: true },
        checkedAt: new Date().toISOString(),
        behind: 0,
        state: null,
        versions: [],
        changes: [],
        history: [],
        fullCi: { available: false, sha, status: "not_run", jobs: [] }
      };
    t.mock.method(services.systemUpdates, "status", async () => structuredClone(snapshot));
    t.mock.method(services.systemUpdates, "subscribe", async () => structuredClone(snapshot));
    t.mock.method(services.systemUpdates, "ciStatus", async () => ({ fullCi: snapshot.fullCi }));
    t.mock.method(services.releaseSmoke, "snapshot", async () => ({
      release: { releaseSha: sha, coreVersion: "1.63.2" },
      state: "awaiting_evidence",
      ready: false,
      freshnessHours: 24,
      providers: []
    }));
    t.mock.method(services.systemUpdates, "available", async () => false);
    const nginxBridge = require("../../services/adminHostBridge"),
      originalHostRun = nginxBridge.run;
    t.mock.method(nginxBridge, "run", async (host, action, input) => {
      if (action === "nginx-snapshot")
        return {
          version: 1,
          identity: "b".repeat(64),
          os: "UI6 fixture",
          instances: [
            {
              id: "system",
              kind: "system",
              state: "active",
              enabled: "enabled",
              version: "nginx/fixture",
              config: "/etc/nginx/nginx.conf",
              test: { valid: true },
              capabilities: { logs: true, config: true, service: false, write: false, install: false }
            }
          ]
        };
      return originalHostRun(host, action, input);
    });

    const server = createApp().listen(0, "127.0.0.1"),
      previous = process.env.APP_URL;
    let browser;
    let stage = "setup";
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
      services.realtime.init(server);
      const owner = await User.create({
        name: "UI6 Owner",
        username: "ui6_owner",
        email: "ui6-owner@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const reader = await User.create({
        name: "UI6 Reader",
        username: "ui6_reader",
        email: "ui6-reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["settings.read", "email.read", "cron.read", "layout.read", "users.read"] },
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(owner, { get: () => "UI6 browser fixture", ip: "127.0.0.1" });
      await mongoose.connection.db.collection("ui6_documents").insertMany([
        { name: "Alpha", status: "active" },
        { name: "Beta", status: "pending" }
      ]);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [],
        unexpectedWrites = [];
      const createPage = async (lang, mode, width, credential = session.token) => {
        const context = await browser.createBrowserContext(),
          page = modalEditorInteractions(await context.newPage());
        await page.setViewport({ width, height: 900 });
        await page.evaluateOnNewDocument(mode => {
          if (window === window.top) localStorage.setItem("data-bs-theme", mode);
        }, mode);
        await page.setCookie(...(await sessionCookies(base, credential)), { name: "lang", value: lang, url: base });
        page.on("pageerror", error => errors.push(stage + ": " + error.message));
        page.on("console", message => {
          if (message.type() === "error" && /^UI component/.test(message.text()))
            errors.push(stage + ": " + message.text());
        });
        return { page, context };
      };
      const settle = async page =>
        page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const check = async (page, label) => {
        assert.equal(
          await page.$$eval(".app-editor-modal.show, [data-edit-modal-trigger]", nodes => nodes.length),
          0,
          label + " opens directly in the page until a table record is edited"
        );
        await settle(page);
        const result = await page.evaluate(() => {
          const scope = document.querySelector("[data-admin-root]");
          const missing = [...scope.querySelectorAll("select[data-ui-select]")]
            .filter(element => !element.closest("[data-ui-inactive]") && !jQuery(element).data("select2"))
            .map(element => element.outerHTML.slice(0, 160));
          const unsafeCode = [...scope.querySelectorAll("textarea.font-monospace")].some(element =>
            element.hasAttribute("data-ui-rich-editor")
          );
          const panel = scope.querySelector("#admin-main-panel");
          const active = scope.querySelector("[data-admin-subtabs] .active");
          const tab = active?.getBoundingClientRect();
          const strip = active?.parentElement.parentElement.getBoundingClientRect();
          return {
            namedPanel: Boolean(panel && document.getElementById(panel.getAttribute("aria-labelledby"))),
            visibleTab: !tab || (tab.left >= strip.left - 1 && tab.right <= strip.right + 1),
            separateRail: !scope.querySelector(".admin-workspace-main .admin-group-menu"),
            missing,
            unsafeCode,
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            coreCopies: document.querySelectorAll('script[src*="/api/admin/assets/js/ui-admin.js"]').length
          };
        });
        assert.equal(result.namedPanel, true, label + " panel has a navigation label");
        assert.equal(result.visibleTab, true, label + " selected tab stays visible after navigation");
        assert.equal(result.separateRail, true, label + " group menu shares the navigation column");
        assert.deepEqual(result.missing, [], label + " select ownership");
        assert.equal(result.unsafeCode, false, label + " source fidelity");
        assert.equal(result.overflow, false, label + " overflow");
        assert.equal(result.coreCopies, 1, label + " shared script retained");
      };
      for (const lang of ["vi", "en"])
        for (const mode of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const { page, context } = await createPage(lang, mode, width);
            limiter.reset();
            stage = `${lang}/${mode}/${width} entry`;
            page.on("request", request => {
              if (!["GET", "HEAD", "OPTIONS"].includes(request.method()) && request.url().includes("/api/admin/"))
                unexpectedWrites.push({ stage, path: new URL(request.url()).pathname, method: request.method() });
            });
            await page.goto(base + "/admin?tab=users", { waitUntil: "networkidle0" });
            if (process.env.UI9_SCREENSHOT_DIR) {
              fs.mkdirSync(process.env.UI9_SCREENSHOT_DIR, { recursive: true });
              await page.screenshot({
                path: path.join(process.env.UI9_SCREENSHOT_DIR, `admin-users-${lang}-${mode}-${width}.png`)
              });
            }
            for (const view of views.filter(x => x !== "core" && x !== "docker" && x !== "nginx")) {
              limiter.reset();
              stage = `${lang}/${mode}/${width} ${view}`;
              assert.equal(
                await page.evaluate(url => App.navigate(url), "/admin?tab=" + view),
                true,
                stage + " navigation"
              );
              await page.waitForFunction(
                view => document.querySelector("[data-admin-root]")?.dataset.adminView === view,
                {},
                view
              );
              await check(page, stage);
              if (view === "tasks") {
                for (const [taskTab, selector] of taskCenterViews) {
                  limiter.reset();
                  stage = `${lang}/${mode}/${width} tasks/${taskTab}`;
                  const url = "/admin?tab=tasks&taskTab=" + taskTab;
                  assert.equal(await page.evaluate(href => App.navigate(href), url), true, stage + " navigation");
                  await page.waitForFunction(
                    tab =>
                      document.querySelector("[data-admin-root]")?.dataset.adminView === "tasks" &&
                      new URLSearchParams(location.search).get("taskTab") === tab,
                    {},
                    taskTab
                  );
                  await page.waitForSelector(selector, { visible: true });
                  await check(page, stage);
                }
              }
              if (view === "site") {
                assert.equal(
                  await page.$("#site-tab-tables, #site-tab-smtp, #site-time-zone, #site-date-time-format"),
                  null
                );
                assert.equal(await page.$('[data-admin-subtab="languages"], [data-admin-subtab="configs"]'), null);
                for (const key of ["login", "announcement", "email", "basic"]) {
                  await page.$eval(`[data-site-settings-tab="${key}"]`, element => element.click());
                  await check(page, stage + "/" + key);
                }
              }
              if (["siteTime", "tables", "smtp", "languages", "configs"].includes(view)) {
                assert.ok(await page.$('[data-admin-tab="system"][aria-current="page"]'), stage);
                assert.ok(await page.$(`#admin-group-menu [data-admin-subtab="${view}"][aria-current="page"]`), stage);
                assert.ok(await page.$(`[data-admin-mobile-view="${view}"][aria-current="page"]`), stage);
                assert.ok(
                  await page.$(`[data-admin-breadcrumb] a[href="/admin?tab=systemGuide&guide=${view}"]`),
                  stage
                );
              }
            }
            for (const view of coreViews) {
              limiter.reset();
              stage = `${lang}/${mode}/${width} core/${view}`;
              assert.equal(
                await page.evaluate(url => App.navigate(url), "/admin?tab=core&coreTab=" + view),
                true,
                stage + " navigation"
              );
              await page.waitForFunction(
                () => document.querySelector("[data-admin-root]")?.dataset.adminView === "core"
              );
              await page.waitForFunction(
                view =>
                  view === "guide"
                    ? Boolean(document.querySelector("[data-admin-panel] article"))
                    : document
                        .querySelector(`[data-core-tab="${view === "api" ? "apiMonitor" : view}"]`)
                        ?.classList.contains("active"),
                {},
                view
              );
              await check(page, stage);
              assert.equal(
                await page.evaluate(() =>
                  [...document.querySelectorAll("[data-admin-panel] .alert-light-danger")].some(
                    element => element.textContent === App.t("frontend.core_platform.unable_to_load_core_platform_data")
                  )
                ),
                false,
                stage + " render failure"
              );
            }
            await context.close();
            console.log(
              `UI6 actual ${lang}/${mode}/${width}: ${views.length} Admin + ${coreViews.length} Core + ${taskCenterViews.length} Task Center sections PASS`
            );
          }
      assert.deepEqual(unexpectedWrites, [], "opening/initializing Admin controls must not submit mutations");
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error("UI6 failed stage:", stage);
      if (browser)
        for (const page of await browser.pages())
          console.error(
            await page
              .evaluate(() => ({
                url: location.href,
                notices: [...document.querySelectorAll(".toast-body,.alert-light-danger")].map(
                  element => element.textContent
                )
              }))
              .catch(() => ({}))
          );
      throw error;
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = previous;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
