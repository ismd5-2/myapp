"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { randomBytes } = require("node:crypto");
const createApp = require("../../app");
const { id, hash, wrap } = require("../../services/zaloBot/common");
const { realtime, auth } = require("../../services");
const { Bot, Target } = require("../../models/Zalo");
const { sessionCookies } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const uri = process.env.MONGO_URI || "";
test(
  "API center previews are editable and cancelable on mobile and desktop for Zalo and Messenger",
  {
    timeout: 110000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci(?:\?directConnection=true)?$/.test(uri) && "requires local app_ci"
  },
  async t => {
    await mongoose.connect(uri, { dbName: "app_ci_channel_ui_" + randomBytes(8).toString("hex") });
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    t.after(async () => {
      await browser?.close();
      realtime.close();
      await new Promise(resolve => server.close(resolve));
      await require("../../services/eventDeliveries").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      site_url: base,
      site_language: "vi"
    });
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
    const user = await require("../../models/User").create({
      username: "channel_admin",
      name: "Admin",
      email: "channel@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const owner = user._id,
      key = id(),
      botToken = "1234:" + id();
    await Bot.create({
      _id: key,
      owner,
      name: "Office",
      account: hash(key),
      token: wrap(botToken),
      hook: wrap(id()),
      revision: id(),
      active: true,
      verified: true,
      origin: base,
      groupRate: 3,
      daily: 30,
      limit: 300
    });
    await Target.create({
      _id: id(),
      bot: key,
      owner,
      alias: "Group",
      state: "active",
      kind: "GROUP",
      revision: id(),
      chat: wrap("hidden-chat"),
      chatKey: hash("hidden-chat")
    });
    Object.assign(process.env, {
      FB_MESSENGER_OWNER_ID: String(owner),
      FB_PAGE_ID: "12344444",
      FB_PAGE_ACCESS_TOKEN: id() + id(),
      FB_PAGE_APP_SECRET: id() + id(),
      FB_PAGE_VERIFY_TOKEN: id() + id(),
      FB_PERSONAL_ID: "12342222",
      FB_PERSONAL_BRIDGE_SECRET: id() + id()
    });
    for (const [lang, width] of [
      ["vi", 320],
      ["en", 1280]
    ]) {
      const context = await browser.createBrowserContext();
      const { token } = await auth.createSession(user, { ip: "127.0.0.1", get: () => "Channel UI" });
      await context.setCookie(...(await sessionCookies(base, token)), { name: "lang", value: lang, url: base });
      await approve(token);
      const page = await context.newPage();
      page.setDefaultTimeout(16000);
      await page.setViewport({ width, height: 860, isMobile: width < 400, hasTouch: width < 400 });
      await page.setBypassServiceWorker(true);
      await page.setRequestInterception(true);
      const errors = [];
      let executions = 0;
      page.on("pageerror", err => errors.push(err.message));
      page.on("request", req => {
        if (!req.url().startsWith(base + "/") && !/^(data|blob):/.test(req.url())) return void req.abort();
        if (req.url().endsWith("/execute")) {
          executions++;
          if (!req.url().endsWith("/page/execute")) return void req.abort();
        }
        void req.continue();
      });
      const click = async selector => {
        await page.waitForSelector(selector, { visible: true });
        await page.$eval(selector, n => n.click());
      };
      const methods = "[data-api-input=apiMethod]";
      const preview = "[data-api-action=apiPreview]";
      const execute = "[data-api-action=apiExecute]";
      const expectFit = async () => {
        await page.waitForFunction(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1
        );
        const html = await page.content();
        for (const secret of [
          botToken,
          "hidden-chat",
          process.env.FB_PAGE_ACCESS_TOKEN,
          process.env.FB_PAGE_APP_SECRET
        ])
          assert.ok(!html.includes(secret));
      };
      await page.goto(base + "/admin?tab=core&coreTab=zalo", { waitUntil: "domcontentloaded" });
      await click("[data-zalo-action=apiCenter]");
      await page.waitForSelector(methods);
      const label = require("../../locales")(lang).zalo.apiMethod_sendMessage;
      assert.ok((await page.$eval(methods, n => n.textContent)).includes(label));
      await page.select(methods, "sendMessage");
      await page.type("[data-api-input=text]", "Hello");
      await click(preview);
      await page.waitForSelector(execute);
      await expectFit();
      await page.type("[data-api-input=text]", "!");
      assert.equal(await page.$(execute), null);
      await click(preview);
      await click("[data-api-action=apiCancel]");
      assert.equal(await page.$(execute), null);
      await page.goto(base + "/admin?tab=core&coreTab=facebook", { waitUntil: "domcontentloaded" });
      await click("[data-fb-slot=page] [data-fb-action=fbApiCenter]");
      await page.waitForSelector(methods);
      assert.ok((await page.$eval(methods, n => n.textContent)).includes("getPage"));
      await click(preview);
      await click(execute);
      await click(".swal2-confirm");
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("pre")).some(n => n.textContent.includes('"linked": false'))
      );
      await expectFit();
      assert.equal(executions, 1);
      assert.deepEqual(errors, []);
      await context.close();
    }
  }
);
