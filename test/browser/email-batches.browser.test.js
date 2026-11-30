"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  fs = require("node:fs");
const { sessionCookies } = require("../helpers/core-client");
const uri = process.env.EMAIL_BATCHES_TEST_MONGO_URI;
if (uri && !/\/email_batches_test(?:\?|$)/.test(uri)) throw Error("dedicated_email_batches_database_required");
const User = require("../../models/User"),
  Config = require("../../models/Config"),
  Outbox = require("../../models/EmailOutbox");
const services = require("../../services"),
  createApp = require("../../app"),
  batches = require("../../services/emailBatches");
test(
  "Admin email composer, grouped deliveries, failed-only retry, privacy and lifecycle across twelve browser layouts",
  { skip: !uri, timeout: 300000 },
  async () => {
    await mongoose.connect(uri, { dbName: "email_batches_browser_test" });
    await mongoose.connection.dropDatabase();
    let browser, server;
    const errors = [];
    try {
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" },
        {
          key: "table_presentation",
          value: { tables: { "admin.email-batch-picker": { pageSize: 10 } } },
          type: "object"
        }
      ]);
      await services.config.load();
      await Promise.all([Outbox.init(), User.init()]);
      services.realtime.init(server);
      const admin = await User.create({
        name: "Email fixture admin",
        email: "email-admin@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const reader = await User.create({
        name: "Email fixture reader",
        email: "email-reader@example.invalid",
        passwordHash: "unused",
        role: "moderator",
        permissions: { admin: ["email.read"] }
      });
      await User.insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          name: "Fixture " + i + " <img src=x onerror=window.__emailXss=1> " + "Long name ".repeat(7),
          email: "fixture-" + String(i).padStart(3, "0") + "@example.invalid",
          passwordHash: "unused"
        }))
      );
      const session = await services.auth.createSession(admin, { get: () => "Email browser fixture", ip: "127.0.0.1" }),
        cookies = [
          ...(await sessionCookies(base, session.token)),
          { name: "qit_cookie_consent", value: "v1_necessary", url: base }
        ];
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            console.log("Email layout", lang, theme, width);
            require("../../middleware/rateLimit").reset();
            await Outbox.deleteMany({});
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            page.on("pageerror", e => errors.push(e.message));
            await context.setCookie(...cookies, { name: "lang", value: lang, url: base });
            await page.setViewport({ width, height: 900 });
            await page.goto(base + "/admin?tab=outbox&lang=" + lang, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-ui3-outbox]", { timeout: 30000 });
            await page.waitForFunction(() => window.App?.socket?.connected);
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-admin-panel] button")]
                .find(b => b.textContent === App.t("email_batches.compose"))
                .click()
            );
            await page.waitForSelector("[data-email-composer] tbody input[type=checkbox]");
            if (lang === "vi" && theme === "light" && width === 390) {
              const selector = "[data-email-composer] tbody input[type=checkbox]";
              const firstLabel = await page.$eval(selector, check => check.getAttribute("aria-label"));
              await page.$eval(selector, check => check.click());
              const footer = '[data-table-id="admin.email-batch-picker"]';
              assert.equal(await page.$$eval(footer + " form", forms => forms.length), 0);
              await page.$eval(footer + ' [data-table-page="next"]', button => button.click());
              await page.waitForFunction(
                (selector, label) => {
                  const check = document.querySelector(selector);
                  return check && check.getAttribute("aria-label") !== label;
                },
                {},
                selector,
                firstLabel
              );
              await page.$eval(footer + ' [data-table-page="first"]', button => button.click());
              await page.waitForFunction(
                (selector, label) => {
                  const check = document.querySelector(selector);
                  return check?.getAttribute("aria-label") === label && check.checked;
                },
                {},
                selector,
                firstLabel
              );
              await page.$eval(selector, check => check.click());
            }
            await page.$$eval("[data-email-composer] tbody input[type=checkbox]", nodes => {
              nodes[0].click();
              nodes[1].click();
            });
            await page.type("[data-email-composer] input[type=search]", "fixture-000");
            await page.waitForFunction(
              () =>
                document
                  .querySelector("[data-email-composer] tbody")
                  ?.textContent.includes("fixture-000@example.invalid") &&
                document.querySelectorAll("[data-email-composer] tbody input[type=checkbox]").length === 1
            );
            await page.click("[data-email-composer] tbody input[type=checkbox]");
            await page.$eval("[data-email-subject]", el => {
              el.value = "Fixture update <unsafe>";
              el.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await page.$eval("[data-email-html]", el => {
              el.value =
                '<h2>Fixture body</h2><table><tr><td style="color:red">Details</td></tr></table><script>window.__emailXss=1</script>';
              el.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await page.click("[data-email-preview]");
            await page.waitForSelector("[data-email-composer] iframe");
            const preview = await page.$eval("[data-email-composer] iframe", el => ({
              html: el.srcdoc,
              sandbox: el.getAttribute("sandbox")
            }));
            assert.equal(preview.sandbox, "");
            assert.doesNotMatch(preview.html, /<script/);
            assert.match(preview.html, /Fixture body/);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
              true,
              lang + " " + theme + " " + width
            );
            const queued = page.waitForResponse(
              r => new URL(r.url()).pathname === "/api/admin/email-batches" && r.request().method() === "POST"
            );
            await page.locator("[data-email-queue]").click();
            await page.waitForSelector(".swal2-confirm", { visible: true });
            await page.locator(".swal2-confirm").click();
            const response = await queued;
            assert.equal(response.status(), 200);
            const parent = (await response.json()).data;
            assert.equal(parent.batch.total, 3);
            await page.waitForFunction(() => !document.querySelector("[data-email-composer]"));
            await batches.prepare();
            const children = await Outbox.find({ batchParent: parent._id }).sort({ _id: 1 }).lean();
            assert.equal(children.length, 3);
            await Outbox.updateMany(
              { _id: { $in: children.slice(0, 2).map(i => i._id) } },
              { $set: { status: "sent", sentAt: new Date(), payload: "" } }
            );
            await Outbox.updateOne(
              { _id: children[2]._id },
              {
                $set: {
                  status: "batch_failed",
                  attempts: 5,
                  lastError: "550 Fixture <img src=x onerror=window.__emailXss=1>"
                }
              }
            );
            services.realtime.emitLocalPermission("email.read", "email:outbox", {});
            await page.waitForSelector('[data-email-batch="' + parent._id + '"] [data-email-batch-open]');
            assert.equal(await page.$$eval("[data-email-batch]", nodes => nodes.length), 1);
            await page.click('[data-email-batch="' + parent._id + '"] [data-email-batch-open]');
            await page.waitForSelector("[data-email-batch-detail] tbody tr[data-email-recipient]");
            assert.equal(
              await page.$$eval("[data-email-batch-detail] tr[data-email-recipient]", nodes => nodes.length),
              3
            );
            let detailReads = 0;
            page.on("request", r => {
              if (/\/email-batches\/.*\/(?:summary|recipients)/.test(r.url())) detailReads++;
            });
            const before = detailReads;
            await new Promise(r => setTimeout(r, 1100));
            assert.equal(detailReads, before, "no idle HTTP polling");
            await page.locator("[data-email-batch-retry]").click();
            await page.waitForSelector(".swal2-confirm", { visible: true });
            await page.locator(".swal2-confirm").click();
            await page.waitForFunction(() => !document.querySelector("[data-email-batch-retry]")?.disabled);
            for (let i = 0; i < 40; i++) {
              if ((await Outbox.findById(children[2]._id).lean()).status === "batch_pending") break;
              await new Promise(r => setTimeout(r, 50));
            }
            assert.equal((await Outbox.findById(children[2]._id).lean()).status, "batch_pending");
            assert.equal(await Outbox.countDocuments({ batchParent: parent._id, status: "sent" }), 2);
            assert.equal(await page.evaluate(() => window.__emailXss), undefined);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            await page.evaluate(() => window.AdminEmail.dispose());
            await page.waitForFunction(() => !document.querySelector("[data-email-batch-detail]"));
            await page.goto(base + "/admin?tab=users&lang=" + lang, { waitUntil: "domcontentloaded" });
            await page.waitForSelector("[data-admin-users-body] tr", { timeout: 20000 });
            assert.equal(
              await page.evaluate(() =>
                [...document.querySelectorAll("[data-user-toolbar] button")].some(
                  b => b.textContent === App.t("email_batches.compose")
                )
              ),
              true
            );
            await context.close();
          }
      require("../../middleware/rateLimit").reset();
      const sessionReader = await services.auth.createSession(reader, {
          get: () => "Email reader fixture",
          ip: "127.0.0.1"
        }),
        context = await browser.createBrowserContext(),
        page = await context.newPage();
      await context.setCookie(...(await sessionCookies(base, sessionReader.token)));
      await page.goto(base + "/admin?tab=outbox", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-ui3-outbox]", { timeout: 30000 });
      assert.equal(
        await page.evaluate(() =>
          [...document.querySelectorAll("[data-admin-panel] button")].some(
            b => b.textContent === App.t("email_batches.compose")
          )
        ),
        false
      );
      const forbidden = page.waitForResponse(r => new URL(r.url()).pathname === "/api/admin/email-batches/preview");
      await page.evaluate(async () => {
        try {
          await App.request("/api/admin/email-batches/preview", {
            method: "POST",
            body: { mode: "all", subject: "Forbidden", html: "<p>Test</p>" }
          });
        } catch {}
      });
      assert.equal((await forbidden).status(), 403);
      await context.close();
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      if (services.realtime.io) await new Promise(r => services.realtime.io.close(r));
      if (server?.listening) await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
