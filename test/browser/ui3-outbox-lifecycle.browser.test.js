"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Outbox = require("../../models/EmailOutbox");
const services = require("../../services");
const outboxService = require("../../services/emailOutbox");
const secret = require("../../services/secretCrypto");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Outbox vi/en theme/viewport matrix, HTTP ACL, retry, detail and initial-load teardown",
  {
    skip: !process.env.UI3_OUTBOX_MONGO_URI && "requires disposable UI3_OUTBOX_MONGO_URI",
    timeout: 240000
  },
  async t => {
    assert.match(process.env.UI3_OUTBOX_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37079\/app_ci$/);
    await mongoose.connect(process.env.UI3_OUTBOX_MONGO_URI, { dbName: "app_ci_ui3_outbox30" });
    const oldUrl = process.env.APP_URL;
    let browser,
      server,
      sent = 0;
    t.mock.method(services.email, "send", async message => {
      sent++;
      return { messageId: message.messageId, accepted: [message.to], rejected: [], response: "250 fixture accepted" };
    });
    try {
      await mongoose.connection.dropDatabase();
      const makeUser = (name, role, permissions = {}) =>
        User.create({
          name,
          username: name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role,
          permissions,
          settings: { loginAlerts: false }
        });
      const admin = await makeUser("ui3_outbox_admin", "admin");
      const reader = await makeUser("ui3_outbox_reader", "user", { admin: ["email.read"] });
      const outsider = await makeUser("ui3_outbox_none", "user");
      const expires = new Date(Date.now() + 86400000);
      const mail = await Outbox.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          to: "outbox-" + i + "@example.invalid",
          subject: "UI3 mail " + i + " <img src=x onerror=window.ui3Injection=1>",
          payload: secret.encrypt(
            JSON.stringify({
              to: "outbox-" + i + "@example.invalid",
              subject: "Fixture " + i,
              text: "BODY_" + i,
              html: "<img src=x onerror=window.ui3Injection=1>"
            })
          ),
          status: "pending",
          nextAttemptAt: expires,
          expiresAt: expires,
          purgeAt: expires
        }))
      );
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      services.realtime.init(server);
      const session = await services.auth.createSession(admin, { get: () => "UI3 outbox", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const rows = "[data-ui3-outbox] > .border-bottom",
        errors = [];
      const act = async (page, index, key) => {
        const button = await page.waitForFunction(
          ({ index, key }) => {
            const row = document.querySelectorAll("[data-ui3-outbox] > .border-bottom")[index];
            return (
              row &&
              [...row.querySelectorAll("button")].find(
                button => button.textContent.trim() === App.t("frontend.admin_operations." + key)
              )
            );
          },
          {},
          { index, key }
        );
        await button.evaluate(node => node.click());
        await button.dispose();
      };
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
      };
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage(),
              urls = [];
            page.on("pageerror", error => {
              errors.push(error.message);
              console.error("Outbox pageerror", error.message);
            });
            page.on("request", req => {
              if (req.url().includes("/api/admin/outbox?")) urls.push(req.url());
            });
            await page.setViewport({ width, height: 844 });
            await page.evaluateOnNewDocument(theme => {
              localStorage.setItem("data-bs-theme", theme);
              window.ui3Injection = 0;
            }, theme);
            await page.setCookie(
              { name: "auth_token", value: session.token, url: base, httpOnly: true },
              { name: "lang", value: lang, url: base }
            );
            const retry = lang === "en" && theme === "dark" && width === 320;
            if (retry) {
              let fail = true;
              await page.setRequestInterception(true);
              page.on("request", req => {
                if (fail && req.url().includes("/api/admin/outbox?")) {
                  fail = false;
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture retry" })
                  });
                } else void req.continue();
              });
            }
            await page.goto(base + "/admin?tab=outbox", { waitUntil: "networkidle0" });
            if (retry) {
              await page.waitForSelector("[data-app-infinite-status] button:not(.d-none)");
              await page.$eval("[data-app-infinite-status] button:not(.d-none)", button => button.click());
            }
            await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, {}, rows);
            assert.equal(await page.$$eval("[data-app-infinite-sentinel]", nodes => nodes.length), 1);
            await act(page, 0, "view_email_details");
            await page.waitForSelector("#email-outbox-detail-modal.show", { timeout: 6000 }).catch(async error => {
              console.log(
                "Outbox detail diagnostic",
                await page.evaluate(() => ({
                  toast: document.querySelector(".app-toast-host")?.textContent,
                  modal: document.querySelector("#email-outbox-detail-modal")?.outerHTML.slice(0, 600),
                  bootstrap: typeof bootstrap
                }))
              );
              throw error;
            });
            assert.ok(await page.$eval("#email-outbox-detail-modal", node => node.textContent.includes("BODY_26")));
            assert.equal(await page.$$eval("#email-outbox-detail-modal img", nodes => nodes.length), 0);
            await page.waitForFunction(
              () => !bootstrap.Modal.getInstance(document.querySelector("#email-outbox-detail-modal"))?._isTransitioning
            );
            await page.$eval("#email-outbox-detail-modal [data-bs-dismiss]", button => button.click());
            await page.waitForFunction(() => !document.querySelector("#email-outbox-detail-modal.show"));
            await page.$eval(rows + ":last-of-type", row => row.scrollIntoView({ block: "end" }));
            for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1400 });
            await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, {}, rows);
            assert.ok(urls.some(url => url.includes("limit=10") && url.includes("cursor=")));
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            assert.equal(await page.evaluate(() => window.ui3Injection), 0);
            if (width !== 390)
              await page.screenshot({ path: "/tmp/ui3-outbox30-" + lang + "-" + theme + "-" + width + ".png" });
            await page.waitForFunction(() => App.socket?.connected);
            const prior = urls.length;
            await Outbox.updateOne({ _id: mail[26]._id }, { $set: { subject: "LIVE_" + lang + theme + width } });
            services.realtime.emitLocalPermission("email.read", "email:outbox", {});
            await page.waitForFunction(sel => document.querySelector(sel)?.textContent.includes("LIVE_"), {}, rows);
            assert.ok(urls.length > prior, "socket invalidates HTTP cursor list");
            if (retry) {
              await page.evaluate(() => {
                window.ui3OriginalRequest = App.request;
                window.ui3Details = [];
                App.request = (url, options) =>
                  /\/outbox\/[a-f0-9]{24}$/.test(url)
                    ? new Promise(resolve => ui3Details.push({ resolve, signal: options.signal }))
                    : ui3OriginalRequest(url, options);
              });
              await act(page, 0, "view_email_details");
              await act(page, 1, "view_email_details");
              await page.waitForFunction(() => ui3Details.length === 2);
              assert.equal(await page.evaluate(() => ui3Details[0].signal.aborted), true);
              await page.evaluate(() =>
                ui3Details[1].resolve({ data: { subject: "CURRENT_DETAIL", message: { text: "CURRENT_BODY" } } })
              );
              await page.waitForFunction(() =>
                document.querySelector("#email-outbox-detail-modal.show")?.textContent.includes("CURRENT_BODY")
              );
              await page.evaluate(() =>
                ui3Details[0].resolve({ data: { subject: "STALE_DETAIL", message: { text: "STALE_BODY" } } })
              );
              assert.equal(
                await page.$eval("#email-outbox-detail-modal", node => node.textContent.includes("STALE_BODY")),
                false
              );
              await page.waitForFunction(
                () =>
                  !bootstrap.Modal.getInstance(document.querySelector("#email-outbox-detail-modal"))?._isTransitioning
              );
              await page.$eval("#email-outbox-detail-modal [data-bs-dismiss]", button => button.click());
              await page.waitForFunction(() => !document.querySelector("#email-outbox-detail-modal.show"));
              assert.equal(await page.evaluate(() => ui3Details[1].signal.aborted), true);
              await page.evaluate(() => {
                App.request = ui3OriginalRequest;
              });
              await act(page, 0, "view_email_details");
              await page.waitForSelector("#email-outbox-detail-modal.show");
            }
            await leave(page);
            assert.equal(await page.evaluate(() => App.socket.listeners("email:outbox").length), 0);
            await page.waitForFunction(() => !document.querySelector("#email-outbox-detail-modal"));
            if (retry) {
              await page.evaluate(() => {
                window.ui3Initial = null;
                const original = App.request;
                App.request = (url, options) =>
                  url.includes("/api/admin/outbox?")
                    ? new Promise(resolve => {
                        window.ui3Initial = { resolve, signal: options.signal };
                      })
                    : original(url, options);
                document.querySelector('[data-admin-tab="system"]').click();
              });
              await page.waitForSelector('[data-admin-subtab="outbox"]');
              await page.$eval('[data-admin-subtab="outbox"]', button => button.click());
              await page.waitForFunction(() => window.ui3Initial !== null);
              await leave(page);
              assert.equal(await page.evaluate(() => ui3Initial.signal.aborted), true);
              assert.equal(await page.evaluate(() => App.socket.listeners("email:outbox").length), 0);
              await page.evaluate(() =>
                ui3Initial.resolve({ data: { items: [{ to: "LATE_MAIL", subject: "LATE_MAIL" }], nextCursor: null } })
              );
              assert.equal(await page.evaluate(() => document.body.textContent.includes("LATE_MAIL")), false);
            }
            await context.close();
            console.log("Outbox matrix PASS", lang, theme, width);
          }
      // Real Mongo state changes through the real UI handlers; SMTP alone is a local fixture.
      const page = await browser.newPage();
      await page.setCookie({ name: "auth_token", value: session.token, url: base, httpOnly: true });
      await page.goto(base + "/admin?tab=outbox", { waitUntil: "networkidle0" });
      await page.waitForSelector(rows);
      await page.evaluate(() => {
        App.confirm = async () => false;
      });
      await act(page, 0, "cancel_delivery");
      assert.equal((await Outbox.findById(mail[26]._id)).status, "pending");
      await page.evaluate(() => {
        App.confirm = async () => true;
      });
      const cancelled = page.waitForResponse(res => res.url().endsWith("/cancel") && res.status() === 200);
      await act(page, 0, "cancel_delivery");
      await cancelled;
      await page.waitForFunction(
        sel => document.querySelector(sel)?.textContent.includes(App.t("frontend.admin_operations.cancelled")),
        {},
        rows
      );
      assert.equal((await Outbox.findById(mail[26]._id).select("+payload")).payload, "");
      await act(page, 1, "send_now");
      await page.waitForSelector("#email-outbox-detail-modal.show");
      assert.equal((await Outbox.findById(mail[25]._id)).status, "sent");
      assert.equal(sent, 1);
      await page.waitForFunction(
        () => !bootstrap.Modal.getInstance(document.querySelector("#email-outbox-detail-modal"))?._isTransitioning
      );
      await page.$eval("#email-outbox-detail-modal [data-bs-dismiss]", button => button.click());
      await page.waitForFunction(() => !document.querySelector("#email-outbox-detail-modal.show"));
      await act(page, 2, "queue_for_retry");
      await page.waitForResponse(res => res.url().endsWith("/retry") && res.status() === 200);
      assert.equal((await Outbox.findById(mail[24]._id)).attempts, 0);
      await page.evaluate(() => {
        App.confirm = async () => false;
      });
      await act(page, 0, "delete_from_outbox");
      assert.ok(await Outbox.exists({ _id: mail[26]._id }));
      await page.evaluate(() => {
        App.confirm = async () => true;
      });
      await act(page, 0, "delete_from_outbox");
      await page.waitForResponse(res => res.request().method() === "DELETE" && res.status() === 200);
      assert.equal(await Outbox.exists({ _id: mail[26]._id }), null);
      await page.close();

      for (const user of [reader, outsider]) {
        const page = await browser.newPage();
        const auth = await services.auth.createSession(user, { get: () => "UI3 reader", ip: "127.0.0.1" });
        await page.setCookie({ name: "auth_token", value: auth.token, url: base, httpOnly: true });
        await page.goto(base + "/admin?tab=outbox", { waitUntil: "networkidle0" });
        if (user === reader) {
          await page.waitForSelector(rows);
          assert.equal(
            await page.$$eval("[data-ui3-outbox] button", nodes =>
              nodes.some(n => n.textContent.trim() === App.t("frontend.admin_operations.delete_from_outbox"))
            ),
            false
          );
          await act(page, 0, "view_email_details");
          await page.waitForSelector("#email-outbox-detail-modal.show");
        }
        const statuses = await page.evaluate(async id => {
          const get = await fetch("/api/admin/outbox?limit=10");
          const token = decodeURIComponent(document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/)?.[1] || "");
          const post = await fetch("/api/admin/outbox/" + id + "/retry", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
            body: "{}"
          });
          return [get.status, post.status];
        }, String(mail[24]._id));
        assert.deepEqual(statuses, user === reader ? [200, 403] : [403, 403]);
        await page.close();
      }
      await Outbox.deleteMany({});
      const emptyPage = await browser.newPage();
      await emptyPage.setCookie({ name: "auth_token", value: session.token, url: base, httpOnly: true });
      await emptyPage.goto(base + "/admin?tab=outbox", { waitUntil: "networkidle0" });
      await emptyPage.waitForFunction(() =>
        document
          .querySelector("[data-ui3-outbox]")
          ?.textContent.includes(App.t("frontend.admin_operations.outbox_empty"))
      );
      assert.equal(await emptyPage.$$eval("[data-ui3-outbox] > .border-bottom", rows => rows.length), 0);
      await emptyPage.close();
      assert.deepEqual(errors, []);
      assert.equal(sent, 1);
    } finally {
      await browser?.close();
      await outboxService.stop();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
