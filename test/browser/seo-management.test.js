const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  crypto = require("crypto");
const createApp = require("../../app"),
  User = require("../../models/User"),
  services = require("../../services"),
  seo = require("../../services/seoManagement"),
  inspector = require("../../services/seoInspector"),
  v = require("../../services/seoValidation");
test(
  "SEO dashboard vi/en 390/1280: real draft/preview/publish/cancel, imports, XSS, reader rights and dirty realtime conflict",
  { timeout: 240000 },
  async () => {
    const uri = process.env.UI3_SEO_MONGO_URI || process.env.WALLET_MONGO_URI || "";
    assert.ok(
      /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/.test(uri) || uri === "mongodb://127.0.0.1:37149/app_ci"
    );
    await mongoose.connect(uri, {
      dbName: "app_ci_seo_browser",
      directConnection: uri === "mongodb://127.0.0.1:37149/app_ci"
    });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const oldFetch = inspector.fetchPublic,
      oldUrl = process.env.APP_URL;
    try {
      await new Promise(r => server.once("listening", r));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      services.realtime.init(server);
      inspector.fetchPublic = async path => {
        const response = await fetch(base.replace("localhost", "127.0.0.1") + path, {
          redirect: "manual",
          headers: { "user-agent": "SiteSeoBot/1.0" }
        });
        return { status: response.status, headers: Object.fromEntries(response.headers), html: await response.text() };
      };

      const users = await User.create(
        ["admin", "reader"].map(name => ({
          name,
          username: "seo_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "admin" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["seo.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );

      const sessions = [];
      for (const user of users)
        sessions.push(await services.auth.createSession(user, { get: () => "SEO browser", ip: "127.0.0.1" }));

      browser = await puppeteer.launch({
        executablePath: process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      async function pageFor(index, lang, width) {
        const c = await browser.createBrowserContext(),
          p = modalEditorInteractions(await c.newPage());
        await p.setViewport({ width, height: 850, hasTouch: width === 390 });
        await p.setCookie(...(await sessionCookies(base, sessions[index].token)), {
          name: "lang",
          value: lang,
          url: base
        });
        p.on("pageerror", e => errors.push(e.message));
        await p.goto(base + "/admin?tab=seo", { waitUntil: "domcontentloaded" });
        await p.waitForSelector('[data-seo-tab="overview"]');
        return { p, c };
      }
      async function response(p, suffix, action) {
        const promise = p.waitForResponse(
          r => r.url() === base + "/api/admin/seo" + suffix && r.request().method() === "POST"
        );
        await action();
        const r = await promise;
        assert.equal(r.status(), 200, await r.text());
        return (await r.json()).data;
      }
      for (const lang of ["vi", "en"])
        for (const width of [390, 1280]) {
          const { p, c } = await pageFor(0, lang, width);
          await p.locator('[data-seo-tab="overview"]').click();
          const overviewSwitch = '[data-seo-field="enabled"]';
          const overviewLabel = overviewSwitch + " + .form-check-label";
          const toggle = await p.$eval(overviewSwitch, e => ({
            checked: e.checked,
            role: e.getAttribute("role"),
            isSwitch: e.closest("label")?.classList.contains("form-switch"),
            width: e.getBoundingClientRect().width
          }));
          assert.equal(toggle.role, "switch");
          assert.equal(toggle.isSwitch, true);
          assert.ok(toggle.width >= 24 && toggle.width < 100, "SEO switch must not render as a full-width text field");
          if (!toggle.checked) await p.locator(overviewLabel).click();
          assert.equal(await p.$eval(overviewSwitch, e => e.checked), true);
          await p.locator('[data-seo-tab="global"]').click();
          const title = "SEO " + lang + " " + width + " <img src=x onerror=attack()>";
          await p.locator('[data-seo-pane="global"] [data-seo-field="title"]').fill(title);
          await p
            .locator('[data-seo-pane="global"] [data-seo-field="description"]')
            .fill("Public SEO description for search and sharing. ".repeat(2));
          assert.equal(await p.$eval("[data-seo-publish]", e => e.disabled), true);
          const checkRedirect = lang === "vi" && width === 390;
          if (checkRedirect) {
            await p.locator('[data-seo-tab="redirects"]').click();
            await p.locator("[data-seo-redirect-from]").fill("/seo-browser-shortcut");
            const redirectSwitch = "[data-seo-redirect-enabled]";
            const redirectLabel = redirectSwitch + " + .form-check-label";
            assert.equal(await p.$eval(redirectSwitch, e => e.checked), true);
            await p.locator(redirectLabel).click();
            assert.equal(await p.$eval(overviewSwitch, e => e.checked), false);
            await p.locator(redirectLabel).click();
            assert.equal(await p.$eval(overviewSwitch, e => e.checked), true);
            await p.locator("[data-seo-redirect-to]").fill("https://example.com");
            await p.locator("[data-seo-redirect-save]").click();
            await p.locator("[data-seo-redirect-edit]").click();
            await p.locator("[data-seo-redirect-from]").fill("/seo-browser-updated");
            await p.select("[data-seo-redirect-status]", "302");
            await p.locator("[data-seo-redirect-save]").click();
          }
          const saved = await response(p, "/save", () => p.locator("[data-seo-save]").click());
          assert.equal(saved.draft.global.title, title);
          assert.equal(saved.draft.enabled, true);
          if (checkRedirect)
            assert.deepEqual(saved.draft.redirects, [
              { from: "/seo-browser-updated", to: "https://example.com/", status: 302 }
            ]);
          await p.waitForFunction(() => !document.querySelector("[data-seo-save]").disabled);
          await response(p, "/preview", () => p.locator("[data-seo-preview-action]").click());
          await p.waitForFunction(() => !document.querySelector("[data-seo-publish]").disabled);
          assert.match(await p.$eval("[data-seo-preview]", e => e.textContent), /onerror=attack/);
          assert.equal(await p.$("[data-seo-preview] img"), null);
          const before = (await seo.get()).publishedRevision;
          await p.locator("[data-seo-publish]").click();
          await p.locator(".swal2-cancel").click();
          await p.waitForFunction(() => !document.querySelector("[data-seo-publish]").disabled && !Swal.isVisible());
          assert.equal((await seo.get()).publishedRevision, before);
          const published = await response(p, "/publish", async () => {
            await p.locator("[data-seo-publish]").click();
            await p.locator(".swal2-confirm").click();
          });
          assert.ok(published.publishedRevision > before);
          assert.equal(published.published.enabled, true);
          await p.waitForFunction(() => !document.querySelector("[data-seo-save]").disabled);
          const publicHtml = await (await fetch(base.replace("localhost", "127.0.0.1") + "/")).text();
          assert.match(publicHtml, /<title>SEO/);
          assert.match(publicHtml, /&lt;img src=x onerror=attack\(\)&gt;/);
          if (checkRedirect) {
            await p.locator('[data-seo-tab="redirects"]').click();
            const checkedRedirect = p.waitForResponse(r => r.url().includes("/api/admin/seo/check?path="));
            await p.locator("[data-seo-redirect-check]").click();
            assert.equal((await checkedRedirect).status(), 200);
            await p.waitForFunction(() =>
              document.querySelector("[data-seo-redirect-result]")?.textContent.includes("HTTP 302")
            );
            assert.match(
              await p.$eval("[data-seo-redirect-result]", e => e.textContent),
              /HTTP 302 → https:\/\/example\.com\//
            );
          }
          await p.locator('[data-seo-tab="pages"]').click();
          assert.equal(await p.$eval('[data-seo-pane="pages"]', e => e.textContent.includes("seo_manager.")), false);
          const reader = await pageFor(1, lang, width);
          assert.equal(await reader.p.$("[data-seo-save]"), null);
          assert.equal(await reader.p.$("[data-seo-publish]"), null);
          await reader.p.locator('[data-seo-tab="global"]').click();
          assert.equal(await reader.p.$eval('[data-seo-field="siteName"]', e => e.disabled), true);
          await reader.p.locator('[data-seo-tab="tools"]').click();
          const check = reader.p.waitForResponse(r => r.url().includes("/api/admin/seo/check?"));
          await reader.p.$eval('[data-seo-pane="tools"] button', e => e.click());
          // Invoke the first diagnostics button by DOM position: actual click calls the registered handler.

          const checked = await check;
          assert.equal(checked.status(), 200);
          await reader.p.waitForSelector('[data-seo-pane="tools"] h3');
          await reader.c.close();
          await c.close();
        }
      const { p, c } = await pageFor(0, "vi", 1280);
      await p.locator('[data-seo-tab="global"]').click();
      await p.locator('[data-seo-pane="global"] [data-seo-field="title"]').fill("Unsaved local draft");
      const state = await seo.get();
      const req = {
        user: users[0],
        authSessionId: (await services.auth.verifySession(sessions[0].token)).sessionId,
        lang: "vi",
        get: () => "Test",
        ip: "127.0.0.1"
      };
      await seo.mutate(
        req,
        {
          revision: state.revision,
          requestId: crypto.randomUUID(),
          draft: { ...state.draft, global: { ...state.draft.global, title: "Remote newer draft" } }
        },
        "save"
      );
      await p.waitForFunction(() => {
        const card = document.querySelector(".border-warning");
        return card && !card.classList.contains("d-none");
      });
      assert.equal(
        await p.$eval('[data-seo-pane="global"] [data-seo-field="title"]', e => e.value),
        "Unsaved local draft"
      );
      const conflict = p.waitForResponse(r => r.url().endsWith("/api/admin/seo/save"));
      await p.locator("[data-seo-save]").click();
      assert.equal((await conflict).status(), 409);
      await p.waitForFunction(() => !document.querySelector("[data-seo-save]").disabled);
      const reload = p.waitForResponse(r => r.url() === base + "/api/admin/seo");
      await p.evaluate(() =>
        [...document.querySelectorAll("#admin-panel button")].find(b => b.textContent === "Tải lại")?.click()
      );
      // Locate using translated caption independently of container IDs.
      if (!(await p.$(".swal2-popup"))) {
        await p.evaluate(() =>
          [...document.querySelectorAll("button")].find(b => b.textContent === App.t("seo_manager.reload")).click()
        );
      }
      await p.locator(".swal2-confirm").click();
      await reload;
      await p.waitForFunction(
        () =>
          document.querySelector('[data-seo-pane="global"] [data-seo-field="title"]')?.value === "Remote newer draft"
      );
      // Server-normalized JSON import remains a local draft until Save.
      await p.locator('[data-seo-tab="tools"]').click();
      const imported = {
        format: "website-seo-v1",
        draft: { ...v.defaults(), global: { ...v.defaults().global, title: "Imported draft" } }
      };
      const file = await p.$("[data-seo-import]");
      const fs = require("fs");
      fs.writeFileSync("/tmp/seo-browser-import.json", JSON.stringify(imported));
      await response(p, "/validate", () => file.uploadFile("/tmp/seo-browser-import.json"));
      await p.waitForFunction(
        () => document.querySelector('[data-seo-pane="global"] [data-seo-field="title"]')?.value === "Imported draft"
      );
      assert.equal((await seo.get()).draft.global.title, "Remote newer draft");
      assert.deepEqual(errors, []);
      await c.close();
    } finally {
      inspector.fetchPublic = oldFetch;
      if (browser) await browser.close();
      if (services.realtime.io) await new Promise(r => services.realtime.io.close(r));
      else await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
