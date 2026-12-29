"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { randomBytes } = require("node:crypto");
const createApp = require("../../app");

const User = require("../../models/User");
const { id } = require("../../services/zaloBot/common");
const { realtime, auth } = require("../../services");
const { sessionCookies } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const uri = process.env.MONGO_URI || "";
test(
  "Messenger registration is scoped, localized, read-only by default and usable on phone and desktop",
  {
    timeout: 110000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci(?:\?directConnection=true)?$/.test(uri) && "requires local app_ci"
  },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_facebook_ui_" + randomBytes(8).toString("hex") });
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base, site_language: "vi" });
      realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: [
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          "--disable-software-rasterizer",
          "--disable-features=Vulkan",
          "--disable-extensions",
          "--no-zygote"
        ]
      });
      const errors = [];
      await require("../../models/Mcp").Policy.create({
        _id: "mcp",
        enabled: true,
        operations: true,
        revision: id(),
        operationsRevision: id()
      });
      for (const lang of ["vi", "en"]) {
        const context = await browser.createBrowserContext();
        const user = await User.create({
          name: "Facebook Admin",
          username: "facebook_browser_" + lang,
          email: "facebook_" + lang + "@example.invalid",
          passwordHash: "unused",
          role: "admin",
          settings: { loginAlerts: false }
        });
        const { token } = await auth.createSession(user, { ip: "127.0.0.1", get: () => "Messenger browser fixture" });

        const settings = {
          FB_MESSENGER_OWNER_ID: String(user._id),
          FB_PAGE_ID: "2222",
          FB_PAGE_ACCESS_TOKEN: id() + id(),
          FB_PAGE_APP_SECRET: id() + id(),
          FB_PAGE_VERIFY_TOKEN: id() + id(),
          FB_PERSONAL_ID: "3333",
          FB_PERSONAL_BRIDGE_SECRET: id() + id()
        };
        await context.setCookie(...(await sessionCookies(base, token)), { name: "lang", value: lang, url: base });
        await approve(token);
        const page = await context.newPage();
        await page.setViewport({
          width: 384,
          height: 832,
          isMobile: lang === "vi",
          hasTouch: lang === "vi",
          deviceScaleFactor: 2
        });
        page.setDefaultTimeout(16000);
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        page.on("request", req => {
          if (!req.url().startsWith(base + "/") && !/^(data|blob):/.test(req.url())) return void req.abort();
          void req.continue();
        });
        page.on("pageerror", err => errors.push(err.message));
        await page.goto(base + "/admin?tab=core&coreTab=facebook", { waitUntil: "domcontentloaded" });

        const click = async selector => {
          await page.waitForSelector(selector, { visible: true });
          await page.$eval(selector, n => n.click());
        };
        const slot = (name, channel) => '[data-fb-slot="' + channel + '"] [data-fb-action="' + name + '"]';
        const profile = channel => '[data-fb-slot="' + channel + '"]';
        const actions = key => '[data-fb-action="' + key + '"]';
        const labels = require("../../locales")(lang).mcp;
        const enter = async (name, value) =>
          page.$eval(
            "#fb-" + name,
            (n, text) => {
              n.value = text;
            },
            value
          );
        for (const channel of ["page", "personal"]) {
          await click(actions(channel === "page" ? "fbAddPage" : "fbAddPersonal"));
          await page.waitForSelector("#fb-account");
          await enter("label", channel === "page" ? "Office" : "Personal");
          await enter("account", channel === "page" ? settings.FB_PAGE_ID : settings.FB_PERSONAL_ID);
          if (channel === "page") {
            await enter("token", settings.FB_PAGE_ACCESS_TOKEN);
            await enter("appSecret", settings.FB_PAGE_APP_SECRET);
            await enter("verify", settings.FB_PAGE_VERIFY_TOKEN);
            await click("#fb-notifications");
            await enter("url", "https://events.example.org/test");
            await enter("key", id() + id());
          } else {
            assert.ok(await page.$eval("#fb-bridgeSecret", n => n.disabled));
            await enter("session", "c_user=3333; xs=" + settings.FB_PERSONAL_BRIDGE_SECRET);
            await enter("peers", "12345, 56789");
          }
          for (const width of [320, 390, 1280]) {
            await page.setViewport({
              width,
              height: 880,
              isMobile: lang === "vi",
              hasTouch: lang === "vi",
              deviceScaleFactor: 2
            });
            const check = () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1;
            await page.waitForFunction(check, { timeout: 2200 });
          }
          await click("[data-fb-action=fbSave]");
          await page.waitForSelector(slot("fbRegister", channel), { visible: true });
          assert.equal(await page.$("#fb-account"), null);
          const html = await page.content();
          for (const secret of [
            settings.FB_PAGE_ACCESS_TOKEN,
            settings.FB_PAGE_APP_SECRET,
            settings.FB_PAGE_VERIFY_TOKEN,
            settings.FB_PERSONAL_BRIDGE_SECRET
          ])
            assert.equal(html.includes(secret), false);
        }
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 880, isMobile: lang === "vi", hasTouch: lang === "vi" });
          for (const channel of ["personal", "page"]) {
            const selector = '[data-fb-channel="' + channel + '"]';
            const group = await page.$eval(selector, node => ({
              text: node.innerText,
              overflow: node.scrollWidth - node.clientWidth
            }));
            assert.ok(group.text.includes(channel === "page" ? labels.fbPages : labels.fbAccounts));
            assert.ok(group.text.includes(channel === "page" ? "Office" : "Personal"));
            assert.ok(group.overflow <= 1, JSON.stringify({ lang, width, channel }));
          }
        }
        await click(slot("fbCheck", "personal"));
        await page.waitForSelector('[data-fb-state="fbState_checking"]');
        await click(slot("fbStop", "personal"));
        await click(".swal2-confirm");
        await page.waitForSelector('[data-fb-state="fbState_stopped"]');
        await click(slot("fbStart", "personal"));
        await page.waitForSelector('[data-fb-state="fbState_starting"]');
        await click(slot("fbStop", "personal"));
        await click(".swal2-confirm");
        await page.waitForSelector('[data-fb-state="fbState_stopped"]');
        await click(slot("fbRegister", "page"));

        await page.waitForSelector("#mcp-facebook_messages_list");

        const channel = "#mcp-facebook-channel";
        await page.waitForSelector(channel, { visible: true });
        assert.equal(await page.$("[data-fb-channel]"), null);
        assert.deepEqual(await page.$$eval(channel + " option", items => items.map(o => o.textContent)), [
          labels.facebookChoose,
          labels.facebook_page + " · Office · ••••",
          labels.facebook_personal + " · Personal · ••••"
        ]);
        assert.equal(await page.$eval(channel, n => n.value), "page");
        assert.equal(await page.$eval("#mcp-facebookNotify", n => n.disabled), false);
        await click("#mcp-facebookNotify");
        await page.select(channel, "personal");
        assert.equal(await page.$eval("#mcp-facebookNotify", n => n.disabled), true);
        await page.$eval("#mcp-facebookReply", n => n.click());
        await page.select(channel, "page");
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 880, isMobile: lang === "vi", hasTouch: lang === "vi" });
          await page.waitForSelector(channel, { visible: true });
          await page.waitForFunction(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1,
            { timeout: 2500 }
          );
          const result = await page.$eval(channel, n => ({
            flags: [...n.closest("fieldset").querySelectorAll("input")].map(c => c.checked),
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            text: n.closest("fieldset").innerText
          }));
          assert.deepEqual(result.flags, [false, false, false]);
          assert.ok(result.overflow <= 1, JSON.stringify({ lang, width, result }));
          assert.ok(result.text.includes(labels.facebookReply));
        }
        await page.type("#mcp-name", "Example client");
        await page.type("#mcp-redirectUri", base + "/callback");
        await page.$eval("[data-mcp-action=register]", n => n.click());
        await page.waitForSelector("[data-mcp-client]");
        const client = await require("../../models/Mcp").Client.findOne({ owner: user._id }).lean();

        assert.equal(client.tool, "facebook_messages_list");
        assert.equal(client.facebookChannel, "page");
        assert.equal(client.facebookReply, false);
        assert.equal(client.facebookAck, false);
        assert.ok(!(await page.content()).includes(settings.FB_PAGE_ACCESS_TOKEN));
        await page.goto(base + "/admin?tab=core&coreTab=facebook", { waitUntil: "domcontentloaded" });
        for (const name of ["page", "personal"]) {
          await click(profile(name) + " .dropdown-toggle");
          await click(profile(name) + " .dropdown-item.text-danger");
          await click(".swal2-confirm");
          await page.waitForSelector(".swal2-container", { hidden: true });
          await page.waitForSelector(profile(name), { hidden: true });
        }
        assert.equal(await require("../../models/Mcp").Client.exists({ _id: client._id }), null);
        assert.equal(await require("../../models/Facebook").Setup.exists({ owner: String(user._id) }), null);
        await context.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      realtime.close();
      await new Promise(resolve => server.close(resolve));
      await require("../../services/eventDeliveries").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
