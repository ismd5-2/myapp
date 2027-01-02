"use strict";
const { sessionCookies } = require("../helpers/core-client");

const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const cluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");
const limiter = require("../../middleware/rateLimit");

async function waitForStudioSelector(page, selector, diagnostics) {
  try {
    await page.waitForSelector(selector, { timeout: 30000 });
  } catch (error) {
    let pageState;
    try {
      pageState = await page.evaluate(target => {
        const hosts = [...document.querySelectorAll("[data-http-pages-studio], [data-admin-panel]")].slice(0, 3);
        return {
          requestedSelector: target,
          url: location.pathname + location.search,
          admin: (() => {
            const root = document.querySelector("[data-admin-root]");
            return root
              ? {
                  entry: root.dataset.adminEntry || null,
                  ready: root.dataset.ready || null,
                  view: root.dataset.adminView || null,
                  accessText: root.querySelector("[data-admin-access]")?.innerText.slice(0, 400) || ""
                }
              : null;
          })(),
          bodyText: document.body?.innerText.slice(0, 1200) || "",
          hosts: hosts.map(host => ({
            kind: host.matches("[data-http-pages-studio]") ? "http-pages" : "admin-panel",
            text: host.innerText.slice(0, 800),
            studioModes: [...host.querySelectorAll("[data-studio-mode]")].map(tab => tab.dataset.studioMode),
            professionalStudios: host.querySelectorAll(".studio-professional").length
          })),
          loadedAdminAssets: performance
            .getEntriesByType("resource")
            .map(entry => entry.name)
            .filter(url => url.includes("/api/admin/assets/"))
            .slice(-30)
        };
      }, selector);
    } catch (snapshotError) {
      pageState = { snapshotError: snapshotError.message };
    }
    error.message += "; browser diagnostics=" + JSON.stringify({ selector, pageState, ...diagnostics });
    throw error;
  }
}

test(
  "Document Studio: authenticated visual editing preserves variables and responsive vi/en themes",
  { timeout: 240000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    assert.ok(process.env.JWT_SECRET);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_studio_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const previousUrl = process.env.APP_URL;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" },
        ...Array.from({ length: 27 }, (_, index) => ({
          key: "ui3_config_" + String(index + 1).padStart(2, "0"),
          value: "fixture " + String(index + 1),
          type: "string"
        }))
      ]);
      await services.config.load();
      services.realtime.init(server);
      const user = await User.create({
        name: "UI3 fixture",
        username: "ui3_configs_admin",
        email: "ui3-configs@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      browser = await puppeteer.launch({
        timeout: 60000,
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const session = await services.auth.createSession(user, {
        get: () => "Studio isolated browser",
        ip: "127.0.0.1"
      });
      for (const lang of ["vi", "en"])
        for (const mode of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            limiter.reset();
            const page = await browser.newPage(),
              errors = [],
              diagnostics = { pageErrors: [], consoleErrors: [], failedAdminRequests: [], adminErrorResponses: [] };
            page.on("pageerror", error => {
              if (!error.message.includes("document is sandboxed")) {
                errors.push(error.message);
                diagnostics.pageErrors.push(error.message);
              }
            });
            page.on("console", message => {
              if (message.type() === "error") diagnostics.consoleErrors.push(message.text());
            });
            page.on("requestfailed", request => {
              if (request.url().includes("/api/admin/"))
                diagnostics.failedAdminRequests.push({
                  url: request.url(),
                  error: request.failure()?.errorText || "unknown"
                });
            });
            page.on("response", response => {
              if (response.status() >= 400 && response.url().includes("/api/admin/"))
                diagnostics.adminErrorResponses.push({ url: response.url(), status: response.status() });
            });
            await page.setViewport({ width, height: 920 });
            await page.setCookie(
              ...(await sessionCookies(base, session.token)),
              { name: "qit_cookie_consent", value: "v1_necessary", url: base },
              { name: "lang", value: lang, url: base }
            );
            await page.goto(base + "/admin?tab=layout&studio=email", { waitUntil: "domcontentloaded" });
            await waitForStudioSelector(page, "#document-studio-studio_html", diagnostics);
            await waitForStudioSelector(page, "[data-studio-mode=canvas]", diagnostics);
            assert.equal(await page.$eval(".studio-doc-bar", el => getComputedStyle(el).position), "sticky");
            assert.equal(await page.$$eval(".studio-doc-bar .studio-commands button", els => els.length), 3);
            assert.equal(await page.$eval("[data-studio-doc-field=studio_subject]", el => el.hidden), true);
            await page.evaluate(value => document.documentElement.setAttribute("data-bs-theme", value), mode);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + "/" + mode + "/" + width
            );
            assert.equal(
              await page.evaluate(() =>
                [...document.querySelectorAll("button, label")].some(n =>
                  /^nc\.studio_|^studio_pro\./.test(n.textContent)
                )
              ),
              false,
              "translations are resolved"
            );
            if (lang === "vi" && mode === "light" && width === 390) {
              await page.select("[data-admin-panel] select", "email:welcome");
              await page.waitForFunction(
                () => document.querySelector("#document-studio-studio_subject")?.hidden === false
              );
              assert.equal(await page.$eval("[data-studio-doc-field=studio_subject]", el => el.hidden), false);
              await page.evaluate(() => {
                const mode = document.querySelector("#document-studio-studio_mode"),
                  html = document.querySelector("#document-studio-studio_html");
                mode.value = "full";
                mode.dispatchEvent(new Event("input", { bubbles: true }));
                mode.dispatchEvent(new Event("change", { bubbles: true }));
                html.value =
                  '<!doctype html><html><head><meta name="fixture" content="retained"></head><body><p>{{name}}</p><a href="{{link}}">Go</a></body></html>';
                html.dispatchEvent(new Event("input", { bubbles: true }));
              });
              await page.waitForSelector('[data-studio-action="undo"]:not(:disabled)');
              const sample = await page.$eval("#document-studio-studio_html", el => el.value);
              await page.$eval('[data-studio-action="undo"]', el => el.click());
              await page.waitForFunction(
                before => document.querySelector("#document-studio-studio_html").value !== before,
                {},
                sample
              );
              await page.$eval('[data-studio-action="redo"]', el => el.click());
              await page.waitForFunction(
                before => document.querySelector("#document-studio-studio_html").value === before,
                {},
                sample
              );
              await page.click("[data-studio-mode=canvas]");
              await page.waitForFunction(() =>
                document
                  .querySelector("[data-admin-panel] iframe")
                  ?.contentDocument?.body?.textContent.includes("{{name}}")
              );
              await page.evaluate(() => {
                const body = document.querySelector("[data-admin-panel] iframe").contentDocument.body;
                body.querySelector("p").textContent = "Hi {{name}}";
                body.dispatchEvent(new Event("input", { bubbles: true }));
              });
              const save = await page.evaluate(
                () =>
                  [...document.querySelectorAll("button")].find(b => b.textContent === App.t("nc.studio_save"))
                    ?.outerHTML
              );
              assert.ok(save);
              await page.evaluate(() =>
                [...document.querySelectorAll("button")].find(b => b.textContent === App.t("nc.studio_save")).click()
              );
              await page.waitForFunction(
                () => !document.querySelector("#document-studio-studio_html").closest("form").inert
              );
              const saved = await page.evaluate(
                async () => (await App.request("/api/admin/document-templates/email%3Awelcome")).data
              );
              assert.match(saved.draft.html.vi, /Hi \{\{name\}\}/);
              assert.match(saved.draft.html.vi, /href="\{\{link\}\}"/);
              assert.match(saved.draft.html.vi, /name="fixture"/);
              assert.doesNotMatch(saved.draft.html.vi, /example.com\/preview|data-studio/);
            }
            await page.goto(base + "/admin?tab=layout&studio=http", { waitUntil: "load" });
            await waitForStudioSelector(page, "[data-http-pages-studio] [data-studio-mode=canvas]", diagnostics);
            assert.equal(
              await page.evaluate(async value => {
                document.documentElement.setAttribute("data-bs-theme", value);
                await document.fonts.ready;
                return document.documentElement.scrollWidth <= innerWidth + 1;
              }, mode),
              true,
              "HTTP Studio " + lang + "/" + mode + "/" + width
            );
            if (lang === "vi" && mode === "light" && width === 390) {
              await page.evaluate(() => {
                const label = [...document.querySelectorAll("[data-http-pages-studio] label")].find(
                    node => node.textContent === App.t("nc.studio_full")
                  ),
                  deep = label.parentElement.querySelector('input[type="checkbox"]');
                deep.checked = true;
                deep.dispatchEvent(new Event("change", { bubbles: true }));
                const html = document.querySelector("[data-http-pages-studio] textarea.font-monospace");
                html.value =
                  '<!doctype html><html><head><meta name="http-studio-fixture" content="retained"></head><body><h1>NC-HTTP-STUDIO {{code}}</h1><p>{{title}}</p></body></html>';
                html.dispatchEvent(new Event("input", { bubbles: true }));
                const enabled = document.querySelector("[data-http-pages-studio] input.form-check-input");
                enabled.checked = true;
                enabled.dispatchEvent(new Event("input", { bubbles: true }));
              });
              await page.click("[data-http-pages-studio] [data-studio-mode=canvas]");
              await page.waitForFunction(() =>
                [...document.querySelectorAll("[data-http-pages-studio] iframe")].some(frame =>
                  frame.contentDocument?.body?.textContent.includes("{{title}}")
                )
              );
              await page.evaluate(() => {
                const frame = [...document.querySelectorAll("[data-http-pages-studio] iframe")].find(frame =>
                  frame.contentDocument?.body?.textContent.includes("{{title}}")
                );
                frame.contentDocument.body.querySelector("p").textContent = "HTTP {{title}}";
                frame.contentDocument.body.dispatchEvent(new Event("input", { bubbles: true }));
              });
              await page.evaluate(() => {
                const [, css] = document.querySelectorAll("[data-http-pages-studio] textarea.font-monospace");
                css.value = "/*" + " ".repeat(540 * 1024) + "*/";
                css.dispatchEvent(new Event("input", { bubbles: true }));
              });
              const chunk = page.waitForResponse(response => response.url().endsWith("/studio-transfer/chunk"));
              const saving = page.waitForResponse(
                response => response.request().method() === "POST" && response.url().includes("/error-pages/404/save")
              );
              await page.evaluate(() =>
                [...document.querySelectorAll("[data-http-pages-studio] button")]
                  .find(button => button.textContent === App.t("frontend.error_page_manager.save_draft"))
                  .click()
              );
              assert.equal((await chunk).status(), 200);
              assert.equal((await saving).status(), 200);
              const state = await page.evaluate(async () => {
                const { data } = await App.request("/api/admin/error-pages/404");
                return { cssBytes: new TextEncoder().encode(data.draft.css).byteLength, html: data.draft.html.vi };
              });
              assert.match(state.html, /HTTP \{\{title\}\}/);
              assert.match(state.html, /http-studio-fixture/);
              assert.equal(state.cssBytes, 540 * 1024 + 4);
              const publication = page.waitForResponse(
                response =>
                  response.request().method() === "POST" && response.url().includes("/error-pages/404/publish")
              );
              await page.evaluate(() =>
                [...document.querySelectorAll("[data-http-pages-studio] button")]
                  .find(button => button.textContent === App.t("frontend.error_page_manager.publish"))
                  .click()
              );
              await page.waitForSelector(".swal2-confirm", { visible: true });
              await page.click(".swal2-confirm");
              assert.equal((await publication).status(), 200);
              const published = await page.evaluate(async () => (await App.request("/api/admin/error-pages/404")).data);
              assert.match(published.published.html.vi, /HTTP \{\{title\}\}/);
              const result = await fetch(base.replace("localhost", "127.0.0.1") + "/nc-http-studio-missing-fixture");
              assert.equal(result.status, 404);
              assert.match(await result.text(), /NC-HTTP-STUDIO 404/);
            }
            assert.deepEqual(errors, []);
            await page.close();
          }
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = previousUrl;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
