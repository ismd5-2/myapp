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

        Object.assign(process.env, {
          FB_MESSENGER_OWNER_ID: String(user._id),
          FB_PAGE_ID: "2222",
          FB_PAGE_ACCESS_TOKEN: id() + id(),
          FB_PAGE_APP_SECRET: id() + id(),
          FB_PAGE_VERIFY_TOKEN: id() + id(),
          FB_PERSONAL_ID: "3333",
          FB_PERSONAL_BRIDGE_SECRET: id() + id()
        });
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
        await page.goto(base + "/admin?tab=core&coreTab=mcp", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-mcp-action=new]", { visible: true });
        await page.$eval("[data-mcp-action=new]", n => n.click());

        await page.waitForSelector("#mcp-facebook_messages_list");
        await page.$eval("#mcp-facebook_messages_list", n => n.click());
        const channel = "#mcp-facebook-channel";
        await page.waitForSelector(channel, { visible: true });
        const labels = require("../../locales")(lang).mcp;
        assert.deepEqual(await page.$$eval(channel + " option", items => items.map(o => o.textContent)), [
          labels.facebookChoose,
          labels.facebook_page,
          labels.facebook_personal
        ]);
        await page.select(channel, "personal");
        await page.$eval("#mcp-facebookReply", n => n.click());
        await page.select(channel, "page");
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 880, isMobile: lang === "vi", hasTouch: lang === "vi" });
          await page.waitForSelector(channel, { visible: true });
          const result = await page.$eval(channel, n => ({
            flags: [...n.closest("fieldset").querySelectorAll("input")].map(c => c.checked),
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            text: n.closest("fieldset").innerText
          }));
          assert.deepEqual(result.flags, [false, false]);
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
        assert.ok(!(await page.content()).includes(process.env.FB_PAGE_ACCESS_TOKEN));
        await require("../../models/Mcp").Client.deleteOne({ _id: client._id });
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
