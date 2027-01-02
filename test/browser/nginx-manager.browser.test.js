const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const services = require("../../services");
const bridge = require("../../services/adminHostBridge");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Run = require("../../models/NginxOperation");
const Draft = require("../../models/NginxDraft");
const createApp = require("../../app");
const { sessionCookies, until } = require("../helpers/core-client");
test(
  "Nginx six tabs, HTTPS certificates, private draft, cancel/run, logs and teardown in twelve real Chromium layouts",
  {
    skip: !process.env.NGINX_MONGO_URI,
    timeout: 360000
  },
  async () => {
    assert.match(process.env.NGINX_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37111\/app_ci$/);
    process.env.RELEASE_SHA = "a".repeat(40);
    await mongoose.connect(process.env.NGINX_MONGO_URI, { dbName: "app_ci_nginx_browser", autoIndex: false });
    await mongoose.connection.dropDatabase();
    const original = { list: bridge.list, run: bridge.run };
    const receipts = new Map();
    let serial = 0,
      executions = 0,
      snapshotUnavailable = false;
    bridge.list = async () => [
      { id: "primary", source: "updater", configured: true, enabled: true, label: "Fixture primary" }
    ];
    bridge.run = async (host, action, input) => {
      assert.equal(host, "primary");
      if (action === "capacity-reserve" || action === "capacity-release") return {};
      if (action === "nginx-snapshot" && snapshotUnavailable)
        throw new (require("../../services/appError"))(503, "errors.service_unavailable");
      if (action === "nginx-snapshot")
        return {
          version: 1,
          identity: "b".repeat(64),
          os: "Ubuntu fixture",
          checkedAt: Date.now() / 1000,
          instances: [
            {
              id: "system",
              kind: "system",
              version: "nginx/fixture",
              state: "active",
              enabled: "enabled",
              config: "/etc/nginx/nginx.conf",
              binary: "/usr/sbin/nginx",
              mainPid: 123,
              workers: 2,
              serviceDetails: {
                SubState: "running",
                ActiveEnterTimestamp: "2026-11-14 10:00:00 UTC",
                MemoryCurrent: "5000000"
              },
              test: { valid: true },
              capabilities: { service: true, config: true, write: true, logs: true, install: true }
            }
          ]
        };
      if (action === "nginx-config" && input.packages)
        return {
          manager: "apt",
          installed: "1.24.0-1",
          candidate: "1.24.0-2",
          updateAvailable: true,
          checkedAt: Date.now() / 1000
        };
      if (action === "nginx-config" && input.validate)
        return {
          validationVersion: 1,
          valid: !input.params.content.includes("invalid_directive"),
          output: input.params.content.includes("invalid_directive")
            ? "nginx: unknown directive at line 2"
            : "nginx: syntax is ok"
        };
      if (action === "nginx-config")
        return {
          items: [
            {
              id: "b".repeat(24),
              path: "/etc/nginx/nginx.conf",
              content:
                "# <img src=x onerror=window.attacked=true>\nworker_processes auto; events { worker_connections 512; } http { gzip off; }",
              writable: true,
              revision: "d".repeat(64)
            }
          ],
          upstreams: ["app"],
          ports: [8089]
        };
      if (action === "nginx-https") {
        assert.equal(input.instance, "system");
        return {
          version: 1,
          available: true,
          ready: true,
          renewalActive: true,
          upstreams: ["app"],
          items: [
            {
              domain: "site.example.org",
              upstream: "app",
              expiresAt: 2000000000,
              lastCheckedAt: 1900000000,
              result: "https_renewed"
            }
          ]
        };
      }
      if (action === "nginx-sources")
        return { items: [{ id: "c".repeat(24), kind: "access_log", label: "access.log" }] };
      if (action === "nginx-logs")
        return {
          lines: [
            "line-" + ++serial,
            '{"status":200,"request":"GET /test?token=[redacted]"}',
            "<img src=x onerror=window.attacked=true>"
          ],
          cursor: { file: "1:2", offset: serial * 100 },
          olderCursor: { file: "1:2", offset: 0 },
          gap: false,
          dropped: 0
        };
      if (action === "nginx-preview") {
        const id = crypto.randomBytes(16).toString("hex"),
          receipt = {
            id,
            actor: input.actor,
            release: input.release,
            status: "preview",
            progress: 0,
            expiresAt: Date.now() / 1000 + 300,
            preview: { action: input.action, instance: input.instance }
          };
        receipts.set(id, receipt);
        return receipt;
      }
      const row = receipts.get(input.id);
      assert.ok(row);
      if (action === "nginx-execute") {
        executions++;
        row.status = "success";
        row.progress = 100;
      }
      return row;
    };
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
        { key: "site_url", value: base }
      ]);
      await services.config.load();
      await require("../../migrations/20261113_001_nginx_manager").up({ db: mongoose.connection.db });
      services.realtime.init(server);
      const actor = await User.create({
        name: "Nginx Browser",
        email: "nginx-browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        emailVerification: { verified: true },
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(actor, { ip: "127.0.0.1", get: () => "nginx fixture" });
      await Run.insertMany(
        Array.from({ length: 15 }, () => ({
          actor: actor._id,
          host: "primary",
          instance: "system",
          action: "reload",
          sourceSha: process.env.RELEASE_SHA,
          hostOperation: crypto.randomBytes(16).toString("hex"),
          status: "success",
          progress: 100,
          expiresAt: new Date()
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
            const context = await browser.createBrowserContext(),
              page = await context.newPage(),
              errors = [];
            page.on("pageerror", error => {
              errors.push(error.message);
              console.log("PAGE_ERROR", error.message);
            });
            page.on("response", response => {
              if (response.status() >= 400 && response.url().includes("/api/"))
                console.log("API_ERROR", response.status(), response.url());
            });
            await page.setViewport({ width, height: 900 });
            await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            const click = async key =>
              page.evaluate(key => {
                const button = [...document.querySelectorAll("[data-nginx-content] button, .dropdown-item")].find(
                  el => el.textContent === App.t(["nginx_manager", key].join("."))
                );
                if (!button) throw new Error("button missing: " + key);
                button.click();
              }, key);
            const tabClick = async key => {
              const selector = '[data-nginx-tab="' + key + '"]';
              await page.$eval(selector, el => el.scrollIntoView({ behavior: "instant", block: "center" }));
              await page.click(selector);
              await page.waitForSelector(selector + ".active");
            };
            const route =
              lang === "vi" && width === 320 && theme === "light"
                ? "/admin?tab=nginx"
                : "/admin?tab=core&coreTab=nginx";
            await page.goto(base + route, { waitUntil: "domcontentloaded" });
            await page.waitForSelector('[data-nginx-tab="history"]', { timeout: 45000 });
            await page.waitForSelector("[data-nginx-content] dl");
            assert.equal(await page.$$eval("[data-nginx-tab]", rows => rows.length), 6);
            assert.equal(await page.$$eval("[data-nginx-metrics] > div", tiles => tiles.length), 4);
            if (lang === "vi" && width === 320 && theme === "light") {
              snapshotUnavailable = true;
              await click("refresh");
              await page.waitForSelector("[data-nginx-unavailable]");
              assert.equal(await page.$eval("[data-admin-root]", el => el.dataset.adminView), "core");
              assert.equal(await page.$$eval("[data-nginx-content] dl", nodes => nodes.length), 0);
              snapshotUnavailable = false;
              await click("retry");
              await page.waitForSelector("[data-nginx-content] dl");
            }

            assert.equal(await page.$('[data-nginx-tab="service"]'), null);
            await tabClick("https");
            await page.waitForFunction(() =>
              document.querySelector("[data-nginx-content] tbody")?.textContent.includes("site.example.org")
            );
            assert.ok(await page.$("[data-nginx-content] form input[required]"));
            await tabClick("overview");
            await page.waitForSelector("[data-nginx-content] dl");
            const before = executions;
            await click("reload");
            await page.waitForSelector(".swal2-cancel", { visible: true }).catch(async error => {
              console.log("UI_FAILURE", await page.$eval("body", el => el.innerText.slice(-3000)));
              throw error;
            });
            await page.$eval(".swal2-cancel", button => button.click());
            await page.waitForSelector(".swal2-popup", { hidden: true });
            await page.waitForSelector(".swal2-container", { hidden: true });
            assert.equal(executions, before, "cancel does not mutate");
            await click("reload");
            await page.waitForSelector(".swal2-confirm", { visible: true });
            await page.$eval(".swal2-confirm", button => button.click());
            await page.waitForSelector(".swal2-popup", { hidden: true });
            await page.waitForSelector(".swal2-container", { hidden: true });
            await until(() => Promise.resolve(executions === before + 1));
            await page.waitForSelector("[data-nginx-content] tbody tr");
            await tabClick("configuration");
            await page.waitForSelector("[data-nginx-content] input").catch(async error => {
              console.log(
                "CONFIG_STATE",
                lang,
                width,
                theme,
                await page.$eval("body", el => el.innerText.slice(-6000))
              );
              await page.screenshot({ path: "/tmp/nginx-config-failure.png", fullPage: true });
              throw error;
            });
            if ((await page.$$('[data-nginx-tab="configuration"].active')).length === 0)
              throw new Error("configuration tab click did not activate");
            await page.waitForSelector('[data-nginx-basic-field="worker_processes"]');
            assert.equal(await page.$$eval("[data-nginx-basic-field]", nodes => nodes.length), 10);
            await page.$eval('[data-nginx-basic-field="worker_connections"]', el => {
              el.value = "2048";
              el.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await page.$eval("[data-nginx-basic] button", el => el.click());
            await page.waitForFunction(() =>
              document.querySelector("[data-nginx-basic] pre")?.textContent.includes("nginx: syntax is ok")
            );
            const editor = "textarea[data-nginx-file]";
            await page.$eval(editor, el => {
              el.closest("details").open = true;
              el.value = "# changed\nworker_processes auto; events { worker_connections 512; } http { gzip off; }";
            });
            const fileKey = "file-" + "b".repeat(24);
            const priorRevision = (await Draft.findOne({ key: fileKey }).lean())?.revision || 0;
            await click("save_file_draft");
            await until(async () => {
              const saved = await Draft.findOne({ key: fileKey }).lean();
              return (
                saved?.revision > priorRevision &&
                saved?.value.content ===
                  "# changed\nworker_processes auto; events { worker_connections 512; } http { gzip off; }"
              );
            });
            if (
              (lang === "vi" && width === 390 && theme === "light") ||
              (lang === "en" && width === 1280 && theme === "dark")
            )
              await page.screenshot({
                path: "/tmp/nginx-write-" + lang + "-" + width + "-" + theme + ".png",
                fullPage: true
              });
            assert.equal(
              await page.$eval(editor, el => el.closest("details").querySelector("span.fs-8").textContent),
              lang === "vi" ? "2 dòng" : "2 lines"
            );
            await click("format_config");
            await page.$eval(editor, el => {
              el.value = "http { invalid_directive; }";
              el.dispatchEvent(new Event("input"));
            });
            await click("check_syntax");
            await page.waitForFunction(
              () => document.querySelector("[data-nginx-syntax]")?.textContent === App.t("nginx_manager.syntax_invalid")
            );
            await page.$eval(editor, el => {
              el.value = "# changed\nworker_processes auto; events { worker_connections 512; } http { gzip off; }";
              el.dispatchEvent(new Event("input"));
            });
            await click("check_syntax");
            await page.waitForFunction(
              () => document.querySelector("[data-nginx-syntax]")?.textContent === App.t("nginx_manager.syntax_valid")
            );
            assert.equal(executions, before + 1, "syntax checks never execute configuration");
            const fileBefore = executions;
            await click("preview_file");
            await page.waitForSelector(".swal2-confirm", { visible: true });
            await page.$eval(".swal2-cancel", button => button.click());
            await page.waitForSelector(".swal2-popup", { hidden: true });
            await page.waitForSelector(".swal2-container", { hidden: true });
            assert.equal(executions, fileBefore);
            await click("preview_file");
            await page.waitForSelector(".swal2-confirm", { visible: true });
            await page.$eval(".swal2-confirm", button => button.click());
            await page.waitForSelector(".swal2-popup", { hidden: true });
            await page.waitForSelector(".swal2-container", { hidden: true });
            await until(() => Promise.resolve(executions === fileBefore + 1));
            await page.waitForSelector("[data-nginx-content] tbody tr");
            await tabClick("configuration");
            await page.waitForSelector(editor);
            assert.equal(
              await page.$eval(editor, el => el.value),
              "# changed\nworker_processes auto; events { worker_connections 512; } http { gzip off; }"
            );
            assert.equal(await page.$$eval("[data-nginx-preview]", elements => elements.length), 0);
            await click("reset_file");
            await page.waitForSelector(".swal2-confirm", { visible: true });
            await page.$eval(".swal2-confirm", button => button.click());
            await page.waitForSelector(".swal2-popup", { hidden: true });
            await page.waitForSelector(".swal2-container", { hidden: true });
            await page.waitForFunction(() =>
              document.querySelector("textarea[data-nginx-file]")?.value.includes("<img")
            );

            const key = "fixture-" + lang + "-" + width + "-" + theme;
            await page.$$eval(
              "[data-nginx-site] input",
              (inputs, key) => {
                inputs[0].value = key;
                inputs[1].value = "fixture.invalid";
              },
              key
            );
            await click("save_draft");
            await until(async () => Boolean(await Draft.exists({ key })));
            await tabClick("logs");
            await page.waitForFunction(() =>
              document.querySelector("[data-nginx-content] pre")?.textContent.includes("[redacted]")
            );
            assert.equal(
              await page.$eval("[data-nginx-content]", box => Boolean(box.querySelector('img[src="x"]'))),
              false
            );
            await page.waitForFunction(() =>
              document.querySelector("[data-nginx-content] pre")?.textContent.includes('\n  "status"')
            );
            const search = '[data-nginx-content] input.form-control[type="search"]';
            const follow = '[data-nginx-content] input[type="checkbox"]';
            const previous = serial;
            await page.type(search, "test");
            await page.keyboard.press("Enter");
            await page.waitForFunction(
              marker => document.querySelector("[data-nginx-content] pre")?.textContent.includes(marker),
              {},
              "line-" + (previous + 1)
            );
            await page.click(follow);
            await click("reset_filters");
            await page.waitForFunction(() =>
              document.querySelector("[data-nginx-content] pre")?.textContent.includes("[redacted]")
            );
            assert.equal(await page.$eval(search, input => input.value), "");
            assert.equal(await page.$eval(follow, input => input.checked), false);
            await page.select("select[data-nginx-log-format]", "raw");
            await page.waitForFunction(
              () => !document.querySelector("[data-nginx-content] pre")?.textContent.includes('\n  "status"')
            );
            await page.select("select[data-nginx-log-wrap]", "off");
            assert.equal(await page.$eval("[data-nginx-content] pre", el => el.style.whiteSpace), "pre");
            await click("live");
            await page.waitForFunction(() => App.socket?.connected);
            await click("pause");
            await tabClick("installation");
            await page.waitForFunction(() =>
              document.querySelector("[data-nginx-content]")?.textContent.includes("1.24.0-2")
            );
            await page.waitForFunction(() =>
              [...document.querySelectorAll("[data-nginx-content] button")].some(
                x => x.textContent === App.t("nginx_manager.upgrade")
              )
            );
            assert.doesNotMatch(await page.$eval("[data-admin-panel]", el => el.innerText), /nginx_manager\./);
            assert.ok(
              await page.$eval("html", el => el.scrollWidth <= innerWidth + 1),
              "no horizontal page overflow: " + [lang, width, theme].join("/")
            );
            assert.deepEqual(errors, []);
            await page.evaluate(() => App.navigate("/admin?tab=health"));
            await page.waitForFunction(() => !document.querySelector("[data-nginx-tab]"));
            assert.equal(await page.evaluate(() => App.socket?.listeners("nginx:logs").length || 0), 0);
            await context.close();
            process.stdout.write("NGINX_BROWSER_PASS " + [lang, theme, width].join("/") + "\n");
          }
    } finally {
      await browser?.close();
      services.realtime.close();
      await services.systemTasks.stop();
      await new Promise(resolve => server.close(resolve));
      bridge.list = original.list;
      bridge.run = original.run;
      await services.realtimeCluster.stop();
      await services.cache.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
    }
  }
);
