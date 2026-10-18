const traceBrowserPage = require("../helpers/browser-wait-trace");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");
const Endpoint = require("../../models/WebhookEndpoint");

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
    const page = traceBrowserPage(await browser.newPage(), "webhook-owner");
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const session = await services.auth.createSession(owner, { get: () => "Browser test", ip: "127.0.0.1" });
    await page.setCookie(
      { name: "auth_token", value: session.token, url: base, httpOnly: true },
      { name: "lang", value: "vi", url: base }
    );
    await page.goto(base + "/admin?tab=core&coreTab=webhooks", { waitUntil: "domcontentloaded" });
    // Wait for initial admin requests/fonts to settle before navigating a wrapping tab row.
    await page.waitForNetworkIdle({ idleTime: 300 });
    // Open the canonical deep link, avoiding a second page hydration during setup.
    await page.waitForSelector("#webhook-name");
    await page.type("#webhook-name", "Browser receiver");
    await page.type("#webhook-url", "https://receiver.example.com/hooks");
    await page.type("#webhook-events", "user.created");
    await page.evaluate(() => {
      const form = document.querySelector("#webhook-name")?.form;
      window.__browserFormEvents = { clicks: 0, submits: 0 };
      form?.addEventListener("submit", () => window.__browserFormEvents.submits++, true);
      form
        ?.querySelector('button[type="submit"]')
        ?.addEventListener("click", () => window.__browserFormEvents.clicks++, true);
    });
    await page.locator('form:has(#webhook-name) button[type="submit"]').click();
    await page.waitForSelector(".swal2-popup", { visible: true, timeout: 9000 }).catch(async error => {
      console.log(
        "WEBHOOK_FORM_FAILURE_DIAG",
        await page.evaluate(() => {
          const form = document.querySelector("#webhook-name")?.form;
          return {
            href: location.href,
            valid: form?.checkValidity(),
            invalid: [...(form?.elements || [])]
              .filter(el => el.willValidate && !el.validity.valid)
              .map(el => ({ id: el.id, message: el.validationMessage })),
            disabled: document.querySelector("#webhook-name")?.closest("form")?.querySelector("[type=submit]")
              ?.disabled,
            formPresent: !!form,
            events: window.__browserFormEvents,
            toast: document.querySelector("[data-app-toast]")?.textContent,
            modal: document.querySelector(".swal2-popup")?.textContent
          };
        })
      );
      throw error;
    });
    await page.locator(".swal2-confirm").click();
    await page.waitForFunction(() =>
      document.querySelector("[data-admin-panel]").textContent.includes("Browser receiver")
    );
    assert.equal(await Endpoint.countDocuments(), 1);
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
    t.diagnostic("open endpoint actions");
    await clickText("Thao tác");
    await page.waitForSelector(".dropdown-menu.show", { visible: true });
    const refreshed = page.waitForResponse(response => response.url().includes("/api/admin/core/webhooks/?limit=10"));
    services.realtime.emitLocalPermission("webhooks.read", "core:webhooks", {});
    await refreshed;
    assert.equal(
      await page.$eval(".dropdown-menu.show", element => element.isConnected),
      true,
      "unchanged socket refresh retains the open menu"
    );
    t.diagnostic("delete action");
    await clickText("Xóa");
    await page.waitForSelector(".swal2-popup", { visible: true });
    await page.locator(".swal2-cancel").click();
    assert.equal(await Endpoint.countDocuments(), 1, "cancelled delete does not mutate");
    await page.setViewport({ width: 390, height: 844 });
    assert.equal(await page.$eval("#webhook-name", element => element.getBoundingClientRect().right <= 390), true);
    await page.close();
    const readerPage = traceBrowserPage(await browser.newPage(), "webhook-reader");
    const readerSession = await services.auth.createSession(reader, { get: () => "Browser reader", ip: "127.0.0.1" });
    await readerPage.setCookie(
      { name: "auth_token", value: readerSession.token, url: base, httpOnly: true },
      { name: "lang", value: "vi", url: base }
    );
    await readerPage.goto(base + "/admin?tab=core&coreTab=webhooks", { waitUntil: "domcontentloaded" });
    // Wait for initial admin requests/fonts to settle before navigating a wrapping tab row.
    await readerPage.waitForNetworkIdle({ idleTime: 300 });
    // Reader permissions are checked on the canonical core deep link.
    await readerPage.waitForFunction(() =>
      document.querySelector("[data-admin-panel]").textContent.includes("Browser receiver")
    );
    assert.equal(await readerPage.$("#webhook-name"), null);
    assert.equal(
      await readerPage.$eval("[data-admin-panel]", element => element.textContent.includes("Đổi khóa ký")),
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
