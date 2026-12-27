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
test(
  "UI6 actual Admin workflows: form contracts, image Save/Cancel, PWA conversion and reader grants",
  { timeout: 600000 },
  async t => {
    assert.match(
      process.env.MONGO_URI || "",
      /^mongodb:\/\/127\.0\.0\.1:(?:27017\/app_ci|37269\/app_ci_ui6\?directConnection=true)$/
    );
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui6_workflows" });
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
        permissions: { admin: ["settings.read", "cron.read", "layout.read", "users.read"] },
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
        await settle(page);
        const result = await page.evaluate(() => {
          const scope = document.querySelector("[data-admin-root]");
          const missing = [...scope.querySelectorAll("select[data-ui-select]")]
            .filter(element => !element.closest("[data-ui-inactive]") && !jQuery(element).data("select2"))
            .map(element => element.outerHTML.slice(0, 160));
          const unsafeCode = [...scope.querySelectorAll("textarea.font-monospace")].some(element =>
            element.hasAttribute("data-ui-rich-editor")
          );
          return {
            missing,
            unsafeCode,
            overflow: document.documentElement.scrollWidth > innerWidth + 1,
            coreCopies: document.querySelectorAll('script[src*="/api/admin/assets/js/ui-admin.js"]').length
          };
        });
        assert.deepEqual(result.missing, [], label + " select ownership");
        assert.equal(result.unsafeCode, false, label + " source fidelity");
        assert.equal(result.overflow, false, label + " overflow");
        assert.equal(result.coreCopies, 1, label + " shared script retained");
      };
      stage = "Users password/date components";
      limiter.reset();
      const userView = await createPage("vi", "dark", 390);
      await userView.page.goto(base + "/admin?tab=users", { waitUntil: "networkidle0" });
      const readerRow = `tr:has([data-presence-user-id="${reader._id}"])`;
      await userView.page.locator(`${readerRow} [data-bs-toggle="dropdown"]`).click();
      await userView.page.locator(`${readerRow} .dropdown-menu.show .dropdown-item:first-child`).click();
      await userView.page.waitForSelector('[data-ui-password-meter] [role="meter"]');
      const password = "[data-ui-password-meter] input";
      await userView.page.type(password, "x");
      await userView.page.$eval(password, input => input.form.requestSubmit());
      await userView.page.waitForFunction(
        () => document.querySelector("[data-ui-password-meter] input").getAttribute("aria-invalid") === "true"
      );
      assert.equal(
        await userView.page.$(".swal2-container"),
        null,
        "invalid unnamed password cannot reach confirmation"
      );
      await userView.page.type(password, "Example123!");
      await userView.page.$eval('[data-kt-password-meter-control="visibility"]', button => button.click());
      assert.equal(await userView.page.$eval(password, input => input.type), "text");
      assert.equal(
        await userView.page.$eval('[data-kt-password-meter-control="visibility"]', button =>
          button.getAttribute("aria-pressed")
        ),
        "true"
      );
      assert.equal(
        await userView.page.evaluate(() =>
          [...document.querySelectorAll("[data-ui-date]")].every(input => !!input._flatpickr)
        ),
        true
      );
      await userView.page.$eval(password, input => input.scrollIntoView({ block: "center" }));
      await userView.page.screenshot({ path: "/tmp/ui6-users-390.png" });
      await userView.context.close();
      stage = "Core feature role serialization and database tabs";
      await require("../../models/FeatureFlag").create({
        key: "ui6_flag",
        name: "UI6 Flag",
        roles: ["admin", "beta-tester"]
      });
      limiter.reset();
      const coreView = await createPage("en", "dark", 390);
      await coreView.page.emulateTimezone("Asia/Ho_Chi_Minh");
      await coreView.page.goto(base + "/admin?tab=core&coreTab=features", { waitUntil: "networkidle0" });
      await coreView.page.waitForSelector('[data-ui-tags="csv"]');
      await coreView.page.evaluate(() =>
        [...document.querySelectorAll("[data-admin-panel] tr")]
          .find(row => row.textContent.includes("ui6_flag"))
          .querySelector(".dropdown-item")
          .click()
      );
      await coreView.page.waitForFunction(
        () => document.querySelector('[data-ui-tags="csv"]').__tagify?.value.length === 2
      );
      assert.deepEqual(
        await coreView.page.$eval('[data-ui-tags="csv"]', input => input.value.split(",").map(value => value.trim())),
        ["admin", "beta-tester"]
      );
      const flagWrites = [];
      await coreView.page.setRequestInterception(true);
      coreView.page.on("request", request => {
        if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/admin/core/features/ui6_flag") {
          flagWrites.push({ body: JSON.parse(request.postData()), csrf: request.headers()["x-csrf-token"] });
          return request.respond({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ status: false, message: "UI6 controlled feature retry" })
          });
        }
        return request.continue();
      });
      await coreView.page.evaluate(() => document.querySelector('[data-ui-tags="csv"]').__tagify.DOM.input.focus());
      await coreView.page.keyboard.type("ops-user");
      await coreView.page.keyboard.press("Enter");
      await coreView.page.waitForFunction(
        () => document.querySelector('[data-ui-tags="csv"]').__tagify.value.length === 3
      );
      await coreView.page.$eval('[data-ui-tags="csv"]', input => input.form.requestSubmit());
      await coreView.page.waitForSelector(".swal2-confirm", { visible: true });
      const preview = await coreView.page.$eval(".swal2-html-container", dialog => dialog.textContent);
      assert.match(preview, /Review changes to ui6_flag/);
      assert.match(preview, /Roles from admin, beta-tester to admin, beta-tester, ops-user/);
      await coreView.page.click(".swal2-cancel");
      await coreView.page.waitForSelector(".swal2-container", { hidden: true });
      assert.equal(flagWrites.length, 0);
      await coreView.page.$eval('[data-ui-tags="csv"]', input => input.form.requestSubmit());
      await coreView.page.waitForSelector(".swal2-confirm", { visible: true });
      await coreView.page.click(".swal2-confirm");
      await coreView.page.waitForFunction(() => document.querySelector(".app-toast-error"));
      assert.equal(flagWrites.length, 1);
      assert.ok(flagWrites[0].csrf);
      assert.deepEqual(flagWrites[0].body.roles, ["admin", "beta-tester", "ops-user"]);
      assert.equal(flagWrites[0].body.expectedRevision, 0);
      await coreView.page.$eval('[data-ui-tags="csv"]', input => {
        input.disabled = true;
      });
      await coreView.page.waitForFunction(
        () => document.querySelector('[data-ui-tags="csv"]').__tagify.DOM.input.contentEditable === "false"
      );
      await coreView.page.$eval('[data-ui-tags="csv"]', input => {
        input.disabled = false;
      });
      await check(coreView.page, stage);
      limiter.reset();
      assert.equal(
        await coreView.page.evaluate(() => App.navigate("/admin?tab=core&coreTab=explorer&db=app_ci_ui6_workflows")),
        true
      );
      await coreView.page.waitForSelector("[data-db-explorer]");
      await coreView.page.evaluate(() => {
        const field = [...document.querySelectorAll("[data-db-explorer] input")].find(
          input => input.getAttribute("aria-label") === App.t("database_explorer.search_collections")
        );
        field.value = "ui6_documents";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await coreView.page.waitForFunction(() =>
        [...document.querySelectorAll("[data-db-explorer] tr a")].some(link => link.textContent === "ui6_documents")
      );
      await coreView.page.evaluate(() =>
        [...document.querySelectorAll("[data-db-explorer] tr a")]
          .find(link => link.textContent === "ui6_documents")
          .click()
      );
      await coreView.page.waitForSelector("[data-db-workbench]");
      await coreView.page.waitForSelector("[data-db-governance]");
      for (const scope of ["[data-db-workbench]", "[data-db-governance]"]) {
        const modes = await coreView.page.$$eval(scope + " [data-ui-tablist] .nav-link", links =>
          links.map(link => link.dataset.mode)
        );
        for (const mode of modes) {
          await coreView.page.$eval(scope + ' [data-mode="' + mode + '"]', link => link.click());
          await coreView.page.waitForNetworkIdle({ idleTime: 100 });
          await check(coreView.page, scope + "/" + mode);
          assert.equal(
            await coreView.page.$eval(scope + ' [data-mode="' + mode + '"]', link =>
              link.getAttribute("aria-selected")
            ),
            "true"
          );
        }
        const first = await coreView.page.$(scope + " [data-ui-tablist] .nav-link");
        await first.focus();
        await coreView.page.keyboard.press("ArrowRight");
        assert.equal(
          await coreView.page.evaluate(
            scope => document.activeElement === document.querySelectorAll(scope + " [data-ui-tablist] .nav-link")[1],
            scope
          ),
          true
        );
      }
      await coreView.page.screenshot({ path: "/tmp/ui6-database-390.png", fullPage: true });
      stage = "Core Events local calendar to UTC filter contract";
      limiter.reset();
      assert.equal(await coreView.page.evaluate(() => App.navigate("/admin?tab=tasks&taskTab=events")), true);
      await coreView.page.waitForSelector("[data-ui3-core-events]");
      await coreView.page.waitForFunction(
        () =>
          !!document.querySelector("[data-ui3-core-events]").closest(".card").querySelector('[data-ui-date="datetime"]')
            ?._flatpickr
      );
      const expectedFrom = await coreView.page.evaluate(() => new Date("2026-10-26T03:15").toISOString());
      const filtered = coreView.page.waitForResponse(
        response =>
          new URL(response.url()).pathname === "/api/admin/core/events" &&
          new URL(response.url()).searchParams.get("from") === expectedFrom &&
          response.status() === 200
      );
      await coreView.page.evaluate(() => {
        const input = document
          .querySelector("[data-ui3-core-events]")
          .closest(".card")
          .querySelector('[data-ui-date="datetime"]');
        input.value = "2026-10-26T03:15";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.form.requestSubmit();
      });
      await filtered;
      assert.equal(expectedFrom, "2026-10-25T20:15:00.000Z");
      await coreView.context.close();

      stage = "Addon inspector selection and departure";
      limiter.reset();
      const addonView = await createPage("en", "light", 320);
      await addonView.page.goto(base + "/admin?tab=addons", { waitUntil: "networkidle0" });
      await addonView.page.waitForSelector('.dropzone input[type="file"]');
      let inspectRequest, inspectResolve;
      const inspectStarted = new Promise(resolve => {
        inspectResolve = resolve;
      });
      const addonWrites = [];
      await addonView.page.setRequestInterception(true);
      addonView.page.on("request", request => {
        if (request.method() === "POST" && request.url().endsWith("/api/admin/addons/inspect")) {
          inspectRequest = request;
          addonWrites.push({ body: JSON.parse(request.postData()), csrf: request.headers()["x-csrf-token"] });
          inspectResolve();
        } else {
          if (request.method() !== "GET" && request.url().includes("/api/admin/addons"))
            addonWrites.push(request.url());
          request.continue();
        }
      });
      await addonView.page.evaluate(() => {
        const input = document.querySelector('.dropzone input[type="file"]'),
          transfer = new DataTransfer();
        transfer.items.add(new File(["PK-ui6-fixture"], "ui6-package.zip", { type: "application/zip" }));
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await inspectStarted;
      assert.equal(addonWrites.length, 1);
      assert.ok(addonWrites[0].csrf);
      assert.equal(Buffer.from(addonWrites[0].body.archive, "base64").toString(), "PK-ui6-fixture");
      assert.equal(await addonView.page.evaluate(() => App.navigate("/admin?tab=users")), true);
      await inspectRequest.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: true,
          data: {
            manifest: { name: "UI6 late inspector", version: "1.0.0", permissions: [], dataVersion: 1 },
            trust: { trusted: true, source: "official" },
            capabilityDiff: {},
            budget: {},
            digest: "a".repeat(64),
            contentDigest: "b".repeat(64)
          }
        })
      });
      await settle(addonView.page);
      assert.equal(
        await addonView.page.evaluate(() => document.body.textContent.includes("UI6 late inspector")),
        false
      );
      assert.equal(await addonView.page.$(".dz-hidden-input"), null, "departed Dropzone releases its body input");
      assert.equal(addonWrites.length, 1, "selection/inspection never installs a package");
      await addonView.context.close();

      // Exercise the SMTP retry and block all settings/media writes.
      stage = "legacy SMTP link and retry";
      limiter.reset();
      const { page, context } = await createPage("vi", "dark", 390),
        writes = [],
        auxiliaryReads = [];
      await page.setRequestInterception(true);
      page.on("request", request => {
        const path = new URL(request.url()).pathname;
        if (request.method() === "GET" && /^\/api\/admin\/(site-code|email-templates|smtp)$/.test(path)) {
          auxiliaryReads.push(path);
          if (auxiliaryReads.length === 1)
            return request.respond({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({ status: false, message: "SMTP unavailable" })
            });
        }
        if (
          ["PUT", "POST"].includes(request.method()) &&
          /\/api\/admin\/site-settings(?:\/(?:logo|favicon))?$/.test(new URL(request.url()).pathname)
        ) {
          writes.push({
            url: request.url(),
            body: JSON.parse(request.postData()),
            csrf: request.headers()["x-csrf-token"]
          });
          return request.respond({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ status: false, message: "UI6 controlled retry" })
          });
        }
        return request.continue();
      });
      await page.goto(base + "/admin?tab=site&siteTab=smtp", { waitUntil: "domcontentloaded" });
      const retry = "[data-admin-panel] .text-danger + button";
      await page.waitForSelector(retry);
      assert.equal(new URL(page.url()).searchParams.get("tab"), "smtp");
      assert.equal(new URL(page.url()).searchParams.has("siteTab"), false);
      await page.$eval(retry, el => el.click());
      await page.waitForSelector('[data-site-settings-save="smtp"]');
      assert.deepEqual(auxiliaryReads, ["/api/admin/smtp", "/api/admin/smtp"]);
      auxiliaryReads.length = 0;
      stage = "site form and images";
      await page.goto(base + "/admin?tab=site", { waitUntil: "networkidle0" });
      await page.waitForSelector('[data-site-settings-save="basic"]');
      assert.deepEqual(auxiliaryReads, []);
      await page.$eval('[data-site-settings-save="basic"]', el => {
        const field = el.form.querySelector("input[required]");
        field.value = "Unsaved site name";
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.$eval("#site-tab-announcement", el => el.click());
      const editor = "#site-pane-announcement";
      await page.$eval(editor + " textarea", el => {
        el.value = "Preview <b>text</b> " + "a".repeat(250);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.$eval(editor + " .announcement-copy", el => el.childElementCount), 0);
      assert.match(await page.$eval(editor + " .announcement-copy", el => el.textContent), /Preview <b>text<\/b>/);
      assert.equal(await page.$eval(editor + " .announcement-actions [role=status]", el => el.hidden), false);
      assert.ok(await page.$eval(editor + " .announcement-editor", el => el.scrollWidth <= el.clientWidth + 1));
      await page.$eval(editor + " [data-announcement-language]", el => {
        el.value = "en";
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.$eval(editor + " .announcement-preview button", el => el.click());
      // Bootstrap activates the focus trap after its opening transition. Earlier dismissals are ignored.
      await page.waitForSelector('[data-site-announcement][lang="en"].show:focus-within');
      assert.equal(await page.$("[data-site-announcement] [data-announcement-snooze]"), null);
      assert.equal(await page.$eval("[data-site-announcement] .announcement-dismiss", el => el.textContent), "Close");
      await page.click("[data-site-announcement] .announcement-dismiss");
      await page.waitForSelector("[data-site-announcement]", { hidden: true });
      assert.equal(writes.length, 0);
      await page.$eval("#site-tab-basic", el => el.click());
      assert.equal(
        await page.$eval('[data-site-settings-save="basic"]', el => el.form.querySelector("input[required]").value),
        "Unsaved site name"
      );
      await page.$eval("[data-registration-enabled]", el => el.click());
      await page.$eval("#site-pane-basic .website-review:not([hidden]) button", el => el.click());
      assert.equal(await page.$eval("#site-pane-basic .website-review", el => el.hidden), true);
      await page.evaluate(() => {
        const form = document.querySelector('[data-site-settings-save="basic"]').form;
        form.querySelector("input[required]").value = "";
        form.requestSubmit();
      });
      await page.waitForSelector('[aria-invalid="true"]');
      assert.equal(writes.length, 0);
      await page.evaluate(() => {
        const form = document.querySelector('[data-site-settings-save="basic"]').form;
        form.querySelector("input[required]").value = "UI6 Fixture";
        form.querySelector("input[required]").dispatchEvent(new Event("input", { bubbles: true }));
        form.requestSubmit();
        form.requestSubmit();
      });
      await page.waitForSelector(".app-toast-error");
      assert.equal(writes.length, 1);
      assert.equal(writes[0].body.appName, "UI6 Fixture");
      assert.equal(Object.hasOwn(writes[0].body, "timeZone"), false);
      assert.equal(Object.hasOwn(writes[0].body, "dateTimeFormat"), false);
      assert.match(writes[0].body.websiteRevision, /^[a-f0-9]{64}$/);
      assert.ok(writes[0].csrf);
      const pick = async (policy, content, name, type) =>
        page.evaluate(
          (policy, content, name, type) => {
            const input = document.querySelector(`[data-site-image="${policy}"] input[type="file"]`),
              files = new DataTransfer();
            files.items.add(new File([Uint8Array.from(atob(content), c => c.charCodeAt(0))], name, { type }));
            input.files = files.files;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          },
          policy,
          content,
          name,
          type
        );
      const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlN8AAAAASUVORK5CYII=";
      await pick("logo", png, "logo.png", "image/png");
      await page.waitForFunction(() => !document.querySelector('[data-site-image-save="logo"]').disabled);
      assert.equal(writes.length, 1);
      await page.$eval('[data-site-image="logo"] [data-kt-image-input-action="cancel"]', e => e.click());
      assert.equal(writes.length, 1);
      await pick("logo", png, "logo.png", "image/png");
      await page.waitForFunction(() => !document.querySelector('[data-site-image-save="logo"]').disabled);
      await page.$eval('[data-site-image-save="logo"]', e => e.click());
      await page.waitForFunction(() => !document.querySelector('[data-site-image-save="logo"]').disabled);
      assert.equal(writes.length, 2);
      assert.ok(writes[1].csrf);
      assert.match(writes[1].body.data, /^data:image\/png;base64,/);
      const ico = fs.readFileSync(path.join(project, "public/media/logos/favicon.ico")).toString("base64");
      await pick("favicon", ico, "favicon.ico", "image/x-icon");
      await page.waitForFunction(() => !document.querySelector('[data-site-image-save="favicon"]').disabled);
      await page.$eval('[data-site-image-save="favicon"]', e => e.click());
      await page.waitForFunction(() => !document.querySelector('[data-site-image-save="favicon"]').disabled);
      assert.equal(writes.length, 3);
      assert.ok(writes[2].csrf);
      for (const key of ["icon192", "icon512", "appleIcon"])
        assert.match(writes[2].body.pwa[key], /^data:image\/png;base64,/);
      await page.evaluate(() => document.querySelectorAll(".app-toast-close").forEach(button => button.click()));
      await page.screenshot({ path: "/tmp/ui6-site-390.png", fullPage: true });
      await context.close();
      const readerSession = await services.auth.createSession(reader, { get: () => "UI6 reader", ip: "127.0.0.1" });
      limiter.reset();
      stage = "reader grants";
      const readView = await createPage("en", "light", 320, readerSession.token);
      await readView.page.goto(base + "/admin?tab=site", { waitUntil: "networkidle0" });
      await readView.page.waitForSelector('[data-site-settings-save="basic"]');
      assert.equal(await readView.page.$eval('[data-site-settings-save="basic"]', e => e.disabled), true);
      assert.equal(await readView.page.$eval('[data-site-image="logo"] input', e => e.disabled), true);
      await readView.page.evaluate(() => App.navigate("/admin?tab=siteTime"));
      await readView.page.waitForSelector("#site-time-zone:disabled");
      await readView.page.waitForSelector('[data-site-settings-save="siteTime"]:disabled');
      assert.equal(await readView.page.$('[data-admin-subtab="smtp"], [data-admin-subtab="languages"]'), null);
      await readView.page.goto(base + "/admin?tab=site&siteTab=tables", { waitUntil: "domcontentloaded" });
      await readView.page.waitForSelector('[data-table-presentation-form] [name="mode"]:disabled');
      assert.equal(new URL(readView.page.url()).searchParams.get("tab"), "tables");
      assert.equal(new URL(readView.page.url()).searchParams.has("siteTab"), false);
      await readView.context.close();

      stage = "SMTP reader without website permissions";
      const mailReader = await User.create({
        name: "Mail Reader",
        username: "mail_reader_ui6",
        email: "mail-reader-ui6@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["email.read"] },
        settings: { loginAlerts: false }
      });
      const mailSession = await services.auth.createSession(mailReader, { get: () => "UI6 mail", ip: "127.0.0.1" });
      const mailView = await createPage("vi", "dark", 390, mailSession.token);
      const settingsReads = [];
      mailView.page.on("request", req => {
        if (new URL(req.url()).pathname === "/api/admin/site-settings") settingsReads.push(req.url());
      });
      await mailView.page.goto(base + "/admin?tab=smtp", { waitUntil: "domcontentloaded" });
      await mailView.page.waitForSelector('[data-site-settings-save="smtp"]:disabled');
      assert.deepEqual(settingsReads, []);
      assert.equal(await mailView.page.$eval('[data-admin-tab="site"]', item => item.hidden), true);
      assert.ok(await mailView.page.$('[data-admin-tab="system"][aria-current="page"]'));
      assert.equal(
        await mailView.page.$(
          '[data-admin-subtab="siteTime"], [data-admin-subtab="tables"], [data-admin-subtab="configs"]'
        ),
        null
      );
      await mailView.page.type("[data-admin-feature-search] input", "smtp");
      assert.ok(await mailView.page.$('#admin-feature-results a[href="/admin?tab=smtp"]'));
      assert.equal(await mailView.page.$('#admin-feature-results a[href*="siteTab=smtp"]'), null);
      await mailView.context.close();

      stage = "notification recipient pagination";
      limiter.reset();
      const recipientView = await createPage("en", "light", 390);
      const requests = [];
      await recipientView.page.setRequestInterception(true);
      recipientView.page.on("request", req => {
        const url = new URL(req.url());
        if (url.pathname !== "/api/admin/users" || req.method() !== "GET") return req.continue();
        const page = Number(url.searchParams.get("page"));
        requests.push(page);
        const items = [
          {
            _id: String(page).padStart(24, "0"),
            name: "Recipient " + page,
            email: "recipient" + page + "@example.invalid"
          }
        ];
        return req.respond({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: true, data: { items, total: 101 } })
        });
      });
      await recipientView.page.goto(base + "/admin?tab=notifications", { waitUntil: "networkidle0" });
      const recipient = "[data-notification-composer] select[required]";
      for (const page of [2, 3]) {
        await recipientView.page.$eval("[data-notification-composer] [role=status] + div button:last-child", el =>
          el.click()
        );
        await recipientView.page.waitForFunction(
          (selector, page) => document.querySelector(selector)?.options[1]?.textContent.includes("Recipient " + page),
          {},
          recipient,
          page
        );
      }
      const selected = "3".padStart(24, "0");
      await recipientView.page.select(recipient, selected);
      await recipientView.page.$eval("[data-notification-composer] [role=status] + div button:first-child", el =>
        el.click()
      );
      await recipientView.page.waitForFunction(
        selector => document.querySelector(selector)?.options.length === 3,
        {},
        recipient
      );
      assert.equal(await recipientView.page.$eval(recipient, el => el.value), selected);
      assert.deepEqual(requests, [1, 2, 3, 2]);
      stage = "scheduled notification and cancellation";
      const scheduled = await recipientView.page.evaluate(async userId => {
        const url = "/api/admin/notifications";
        const form = document.querySelector("[data-notification-composer]");
        const picker = form.querySelector('option[value="moderator"]').parentElement;
        picker.value = "user";
        picker.dispatchEvent(new Event("change", { bubbles: true }));
        const groupMode = !form.querySelector("select[required]");
        const { data: audience } = await App.request(url + "/audience?role=user");
        const body = {
          userId,
          requestId: crypto.randomUUID(),
          runAt: new Date(Date.now() + 3600000).toISOString(),
          title: "Scheduled",
          message: "Fixture"
        };
        const { data: first } = await App.request(url, { method: "POST", body });
        const { data: retry } = await App.request(url, { method: "POST", body });
        const { data: history } = await App.request(url + "/history");
        await App.request(url + "/" + first.id + "/cancel", { method: "POST", body: {} });
        const { data: cancelled } = await App.request(url + "/history");
        return {
          groupMode,
          hasAudience: audience.total > 0,
          unique: first.id === retry.id && history.length === 1,
          status: cancelled[0].status
        };
      }, String(reader._id));
      assert.deepEqual(scheduled, { groupMode: true, hasAudience: true, unique: true, status: "cancelled" });
      await recipientView.context.close();

      stage = "notification grant without user lookup";
      const sender = await User.create({
        name: "Sender",
        username: "sender_ui6",
        email: "sender-ui6@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["notifications.write"] },
        settings: { loginAlerts: false }
      });
      const senderSession = await services.auth.createSession(sender, { get: () => "UI6 sender", ip: "127.0.0.1" });
      const senderView = await createPage("vi", "dark", 320, senderSession.token);
      const lookups = [];
      senderView.page.on("request", req => {
        if (new URL(req.url()).pathname === "/api/admin/users") lookups.push(req.url());
      });
      await senderView.page.goto(base + "/admin?tab=notifications", { waitUntil: "networkidle0" });
      await senderView.page.waitForSelector("[data-notification-composer] button[type=submit]:disabled");
      assert.deepEqual(lookups, []);
      await senderView.context.close();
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
