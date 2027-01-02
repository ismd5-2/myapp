const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");
const Endpoint = require("../../models/WebhookEndpoint");
const Delivery = require("../../models/WebhookDelivery");

test("browser webhook CRUD, dialog cancellation, delegated reader and mobile layout", { timeout: 90000 }, async t => {
  const uri = process.env.MONGO_URI || "";
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(uri, { dbName: "app_ci_webhook_browser" });
  await mongoose.connection.dropDatabase();
  const previousUrl = process.env.APP_URL;
  const server = createApp().listen(0, "127.0.0.1");
  let browser;
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://localhost:" + server.address().port;
    process.env.APP_URL = base;
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      site_url: base,
      site_language: "vi"
    });
    const owner = await User.create({
      name: "Owner",
      username: "webhook_owner",
      email: "owner@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const reader = await User.create({
      name: "Reader",
      username: "webhook_reader",
      email: "reader@example.invalid",
      passwordHash: "unused",
      permissions: { admin: ["webhooks.read"] },
      settings: { loginAlerts: false }
    });
    await services.webhooks.init();
    services.realtime.init(server);
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const session = await services.auth.createSession(owner, { get: () => "Browser test", ip: "127.0.0.1" });
    await page.setCookie(
      ...(await sessionCookies(base, session.token)),
      { name: "lang", value: "vi", url: base },
      { name: "qit_cookie_consent", value: "v1_necessary", url: base }
    );
    await page.goto(base + "/admin?tab=core&coreTab=webhooks", { waitUntil: "domcontentloaded" });
    await page.setViewport({ width: 1280, height: 900 });
    await page.waitForSelector("#webhook-create", { visible: true });
    await page.$eval("#webhook-create", button => button.scrollIntoView({ block: "center" }));
    await page.locator("#webhook-create").click();
    await page.waitForSelector("#webhook-name", { visible: true });
    await page.type("#webhook-name", "Browser receiver");
    await page.type("#webhook-url", "https://receiver.example.com/hooks");
    const tags = ".wh-editor .tagify__input";
    await page.waitForSelector(tags, { visible: true });
    await page.click(tags);
    await page.keyboard.type("user.created");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".wh-editor .tagify__tag");
    const submit = 'form:has(#webhook-name) button[type="submit"]';
    await page.$eval(submit, button => button.scrollIntoView({ block: "center" }));
    await page
      .locator(submit)
      .filter(button => {
        const box = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      })
      .click();
    await page.waitForSelector(".swal2-popup", { visible: true });
    await page.locator(".swal2-confirm").click();
    await page.waitForFunction(() =>
      document.querySelector("[data-admin-panel]").textContent.includes("Browser receiver")
    );
    assert.equal(await Endpoint.countDocuments(), 1);
    assert.deepEqual((await Endpoint.findOne().lean()).events, ["user.created"]);
    const clickText = async text => {
      await page.mouse.move(0, 0);
      const selector =
        "xpath///*[@data-admin-panel]//*[self::button or self::a][normalize-space(.)=" + JSON.stringify(text) + "]";
      await page.waitForSelector(selector, { visible: true });
      await page.$eval(selector, element => element.scrollIntoView({ block: "center" }));
      await page
        .locator(selector)
        .filter(element => {
          const rect = element.getBoundingClientRect();
          return (
            !element.closest("[inert]") &&
            element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
          );
        })
        .click();
    };
    const clickVisible = async selector => {
      await page.$eval(selector, el => el.scrollIntoView({ block: "center" }));
      await page
        .locator(selector)
        .filter(el => {
          const box = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        })
        .click();
    };
    t.diagnostic("daily charts and incoming action sheet");
    await clickVisible(".wh-trends summary");
    await page.waitForFunction(() => document.querySelectorAll(".wh-day").length === 7);
    await clickVisible('.wh-trends button[data-days="30"]');
    await page.waitForFunction(() => document.querySelectorAll(".wh-day").length === 30);
    await clickVisible(".wh-trends summary");
    await clickText("Thao tác");
    await clickText(await page.evaluate(() => App.t("frontend.webhooks.incoming")));
    await page.waitForSelector(".wh-detail code", { visible: true });
    assert.match(
      await page.$eval(".wh-detail code", el => el.textContent),
      /\/api\/integrations\/webhooks\/[a-f0-9]{24}$/
    );
    await page.keyboard.press("Escape");
    await page.waitForSelector(".wh-detail code", { hidden: true });
    t.diagnostic("open endpoint actions");
    await clickText("Thao tác");
    await page.waitForSelector(".dropdown-menu.show", { visible: true });
    const refreshed = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === "/api/admin/core/webhooks/deliveries" && url.searchParams.get("page") === "1";
    });
    services.realtime.emitLocalPermission("webhooks.read", "core:webhooks", { endpoints: false });
    await refreshed;
    assert.equal(
      await page.$eval(".dropdown-menu.show", element => element.isConnected),
      true,
      "delivery-only refresh retains the open endpoint menu"
    );
    t.diagnostic("delete action");
    await clickText(await page.evaluate(() => App.t("frontend.trash.move_webhook")));
    await page.waitForSelector(".swal2-popup", { visible: true });
    await page.locator(".swal2-cancel").click();
    assert.equal(await Endpoint.countDocuments(), 1, "cancelled delete does not mutate");
    await page.waitForSelector(".swal2-popup", { hidden: true });
    await page.setViewport({ width: 390, height: 844 });
    await clickText("Thao tác");
    await clickText(await page.evaluate(() => App.t("admin.edit")));
    await page.waitForSelector("#webhook-name", { visible: true });
    assert.equal(await page.$eval("#webhook-name", element => element.getBoundingClientRect().right <= 390), true);
    assert.equal(await page.$eval(".wh-editor .tagify__tag-text", el => el.textContent.trim()), "user.created");
    await page.click(tags);
    await page.keyboard.press("Tab");
    await page.focus(tags);
    await page.keyboard.type("webhook");
    await page
      .locator(".tagify__dropdown__item")
      .filter(el => el.textContent.trim() === "webhook.test")
      .click();
    await page.waitForFunction(() => document.querySelector("#webhook-events").value === "user.created,webhook.test");
    await clickVisible(".wh-advanced summary");
    await page.select("#webhook-preset", "discord");
    assert.deepEqual(JSON.parse(await page.$eval("#webhook-template", el => el.value)).allowed_mentions, { parse: [] });
    assert.ok(await page.$eval(".wh-advanced", el => el.scrollWidth <= el.clientWidth + 1));
    await page.focus("#webhook-name");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#webhook-name", { hidden: true });
    assert.deepEqual((await Endpoint.findOne().lean()).events, ["user.created"], "closing discards the edited tags");
    await page.locator(".wh-endpoints tbody .btn-link").click();
    await page.waitForFunction(
      () => document.querySelector("#webhook-filter-endpoint")?.selectedOptions[0]?.text === "Browser receiver"
    );
    assert.equal(await page.$eval("#webhook-filter-period", el => el.value), "");
    const endpoint = await Endpoint.findOne().lean();
    const response = "<img src=x onerror=alert(1)>";
    await Delivery.create({
      endpoint: endpoint._id,
      endpointName: endpoint.name,
      url: endpoint.url,
      dedupeKey: "browser-delivery",
      event: "user.created",
      eventId: String(new mongoose.Types.ObjectId()),
      body: JSON.stringify({ sample: response }),
      status: "failed",
      attempts: 1,
      statusCode: 503,
      lastError: "Service unavailable",
      history: [{ attempt: 1, at: new Date(), statusCode: 503, durationMs: 21, response }]
    });
    services.realtime.emitLocalPermission("webhooks.read", "core:webhooks", { endpoints: false });
    const metric = '.wh-metric[data-status="failed"]';
    await page.waitForFunction(sel => document.querySelector(sel + " strong")?.textContent === "1", {}, metric);
    const filtered = page.waitForResponse(res => {
      const url = new URL(res.url());
      return (
        url.pathname.endsWith("/webhooks/deliveries") &&
        url.searchParams.get("status") === "failed" &&
        url.searchParams.get("period") === "24h" &&
        !url.searchParams.get("endpoint")
      );
    });
    await page.$eval(metric, button => button.scrollIntoView({ block: "center" }));
    await page.locator(metric).click();
    await filtered;
    await page.waitForSelector(".wh-history tbody .wh-error");
    await page.locator(".wh-history tbody .btn-light").click();
    await page.waitForSelector(".wh-detail pre", { visible: true });
    assert.equal(await page.$eval(".wh-detail pre", el => el.textContent), response);
    assert.equal(await page.$(".wh-detail img"), null);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".wh-detail", { hidden: true });
    await page.locator(".wh-history tbody .btn-light-primary").click();
    await page.locator(".swal2-cancel").click();
    assert.equal(await Delivery.countDocuments(), 1, "cancelling replay does not queue another delivery");
    await page.waitForSelector(".swal2-popup", { hidden: true });
    await clickVisible(".wh-pick");
    await clickVisible("#webhook-batch");
    await page.locator(".swal2-cancel").click();
    await page.waitForSelector(".swal2-popup", { hidden: true });
    assert.equal(await Delivery.countDocuments(), 1, "cancelled batch is never enqueued");
    await page.locator(".wh-history .admin-view-heading button").click();
    await page.waitForSelector("#webhook-batch", { hidden: true });
    await page.waitForFunction(() => !document.querySelector("#webhook-filter-period").value);
    assert.equal(await page.$eval("#webhook-filter-status", el => el.value), "");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
    const readerPage = await browser.newPage();
    const readerSession = await services.auth.createSession(reader, { get: () => "Browser reader", ip: "127.0.0.1" });
    await readerPage.setCookie(...(await sessionCookies(base, readerSession.token)), {
      name: "lang",
      value: "en",
      url: base
    });
    await readerPage.setViewport({ width: 320, height: 800 });
    await readerPage.goto(base + "/admin?tab=core&coreTab=webhooks", { waitUntil: "domcontentloaded" });
    await readerPage.waitForFunction(() =>
      document.querySelector("[data-admin-panel]").textContent.includes("Browser receiver")
    );
    assert.equal(await readerPage.$("#webhook-name"), null);
    assert.equal(await readerPage.$("#webhook-create"), null);
    await readerPage.waitForSelector(".wh-history tbody .wh-error");
    assert.equal(await readerPage.$(".wh-history tbody .btn-light-primary"), null);
    assert.equal(await readerPage.$(".wh-endpoints .app-action-menu"), null);
    assert.equal(await readerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await readerPage.$eval("#webhook-history", el => el.textContent), "Delivery history");
    assert.equal(
      await readerPage.$eval("[data-admin-panel]", element =>
        element.textContent.includes(App.t("frontend.webhooks.rotate_signing_secret"))
      ),
      false
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    services.webhooks.stop();
    services.jobQueue.stop();
    services.realtime.close();
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    process.env.APP_URL = previousUrl;
    delete globalThis.configs;
  }
});
