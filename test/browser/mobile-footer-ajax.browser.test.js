"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Notification = require("../../models/Notification");

test("mobile shell supports shortcuts, notifications and AJAX", { timeout: 180000 }, async () => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_mobile_footer_ajax" });
  await mongoose.connection.dropDatabase();
  const server = createApp().listen(0, "127.0.0.1");
  let browser;
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://localhost:" + server.address().port;
    process.env.APP_URL = base;
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "single_login_session", value: false, type: "boolean" },
      { key: "site_url", value: base, type: "string" }
    ]);
    await services.config.load();
    const user = await User.create({
      name: "Mobile",
      username: "mobile_ajax",
      email: "mobile@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const session = await services.auth.createSession(user, { get: () => "browser", ip: "127.0.0.1" });
    const unread = 105;
    await Notification.insertMany(
      Array.from({ length: unread }, (_, index) => ({
        ...(index === 0 ? { category: "account", title: "Inbox fixture", data: { url: "/profile" } } : {}),
        user: user._id,
        titleKey: "notifications.system_title",
        messageKey: "notifications.system_message"
      }))
    );
    services.realtime.init(server);
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 320, height: 844 });
    await page.goto(base + "/auth/login", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.App?.forms));
    await page.click("#kt_sign_in_submit");
    await page.waitForSelector('#login-username[aria-invalid="true"]');
    assert.equal(await page.$eval("#login-password", el => el.getAttribute("aria-invalid")), "true");
    assert.equal(await page.$('[data-2fa-login] [aria-invalid="true"]'), null);
    await page.goto(base + "/", { waitUntil: "domcontentloaded" });
    assert.equal(await page.$("[data-user-quick-access]"), null);
    assert.equal(await page.$("[data-mobile-bottom-nav]"), null);
    const consent = "#app-cookie-consent[data-nosnippet]";
    await page.waitForFunction(() => !document.body.classList.contains("page-loading"));
    await page.waitForSelector(consent, { visible: true });
    for (const [width, height] of [
      [320, 844],
      [337, 337],
      [390, 844],
      [1280, 844]
    ]) {
      await page.setViewport({ width, height });
      const geometry = await page.$eval(consent, banner => {
        const { bottom, right, height } = banner.getBoundingClientRect();
        return {
          position: getComputedStyle(banner).position,
          bottomGap: Math.round(innerHeight - bottom),
          rightGap: Math.round(innerWidth - right),
          height
        };
      });
      assert.equal(geometry.position, "fixed");
      assert.equal(geometry.bottomGap, 16);
      assert.equal(geometry.rightGap, width <= 480 ? 10 : 16);
      if (width <= 480) assert.ok(geometry.height <= height * 0.56 + 1);
    }
    await page.setViewport({ width: 337, height: 337 });
    await page.click(consent + ' [data-cookie-action="customize"]');
    const save = consent + ' [data-cookie-action="save"]';
    await page.waitForSelector(save, { visible: true });
    assert.equal(
      await page.$eval(save, button => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }),
      true
    );
    const contact = '#kt_app_content_container a[href="/support/contact"]';
    // The preferences panel changes size before the cookie ResizeObserver
    // publishes the matching document scroll offset.
    await page.waitForFunction(
      bannerSelector => {
        const banner = document.querySelector(bannerSelector);
        const viewport = document.documentElement;
        const padding = parseFloat(getComputedStyle(viewport).scrollPaddingBottom);
        return padding >= innerHeight - banner.getBoundingClientRect().top;
      },
      {},
      consent
    );
    await page.$eval(contact, link => link.scrollIntoView({ block: "end", behavior: "instant" }));
    await page.waitForFunction(
      (contact, consent) => {
        const link = document.querySelector(contact);
        const rect = link.getBoundingClientRect();
        return (
          rect.bottom < document.querySelector(consent).getBoundingClientRect().top &&
          link.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
        );
      },
      {},
      contact,
      consent
    );
    await page.setViewport({ width: 320, height: 844 });
    const cookies = await sessionCookies(base, session.token);
    await page.setCookie(...cookies.filter(cookie => cookie.name !== "qit_cookie_consent"));
    await page.evaluateOnNewDocument(() => {
      window.bootMarker = Math.random();
    });
    let addonCalls = 0;
    page.on("request", request => {
      if (new URL(request.url()).pathname === "/api/addons") addonCalls++;
    });
    await page.goto(base + "/admin", { waitUntil: "networkidle0" });
    await page.waitForFunction(() => window.App?.navigate && !document.body.classList.contains("page-loading"));
    await page.waitForSelector(consent, { visible: true });
    assert.ok(await page.$('#kt_app_sidebar a[href="/admin"][aria-current="page"]'));
    assert.equal(await page.$$eval('link[data-app-core-style="web-ui"]', links => links.length), 1);
    const spacing = await page.evaluate(() => ({
      barHeight: document.querySelector("[data-mobile-bottom-nav]").getBoundingClientRect().height,
      scrollPadding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
      cookieOffset: parseFloat(getComputedStyle(document.querySelector(".app-cookie-consent")).bottom)
    }));
    assert.equal(spacing.scrollPadding, spacing.barHeight + 30);
    assert.equal(spacing.cookieOffset, spacing.barHeight + 10);
    await page.click(consent + ' [data-cookie-action="necessary"]');
    await page.waitForSelector(consent, { hidden: true });
    const unreadText = await page.evaluate(
      count => App.t("frontend.notifications.unread_notifications", { count }),
      unread
    );
    const mobileNotifications = '[data-mobile-tab="notifications"]';
    const desktopNotifications = "[data-notification-toggle]";
    await page.waitForSelector("[data-mobile-notification-count]:not([hidden])", { visible: true });
    assert.equal(await page.$eval("[data-notification-count]", el => el.textContent), "99+");
    const description = async selector => {
      const root = await page.waitForSelector(selector, { visible: true });
      return (await page.accessibility.snapshot({ root }))?.description;
    };
    assert.equal(await description(mobileNotifications), unreadText);
    await page.setViewport({ width: 1280, height: 844 });
    assert.equal(await description(desktopNotifications), unreadText);
    await page.setViewport({ width: 320, height: 844 });
    await page.click(mobileNotifications);
    await page.waitForSelector(".mobile-notifications-layer [data-notification-status]", { visible: true });
    await page.type("[data-notification-search]", "inbox fixture");
    await page.waitForFunction(() => document.querySelector(".notification-title")?.textContent === "Inbox fixture");
    await page.click("[data-notification-filter-toggle]");
    await page.click('[data-notification-category="account"]');
    await page.waitForSelector('#notification-inbox[aria-busy="false"] [data-notification-mark="read"]');
    assert.equal(await page.$eval("[data-notification-read-all]", button => button.hidden), true);
    await page.click('[data-notification-mark="read"]');
    await page.waitForSelector('[data-notification-mark="unread"]');
    assert.equal(new URL(page.url()).pathname, "/admin");
    await page.click('[data-notification-mark="unread"]');
    await page.waitForSelector('#notification-inbox[aria-busy="false"] [data-notification-mark="read"]');
    await page.click('[data-notification-view="trash"]');
    await page.waitForSelector('#notification-inbox [role="status"]');
    await page.click('[data-notification-view="unread"]');
    await page.waitForSelector('#notification-inbox[aria-busy="false"] [data-notification-mark="read"]');
    assert.equal(await page.$eval("[data-notification-search]", el => el.value), "inbox fixture");
    await page.type("[data-notification-search]", " missing");
    await page.waitForSelector('#notification-inbox [role="status"] button');
    await page.click('#notification-inbox [role="status"] button');
    await page.waitForFunction(() => document.querySelectorAll(".notification-item").length === 20);
    await page.click(".mobile-notifications-layer [data-notification-read-all]");
    await page.waitForSelector("[data-mobile-notification-count][hidden]");
    await page.keyboard.press("Escape");
    assert.equal(
      await description(mobileNotifications),
      await page.evaluate(() => App.t("frontend.notifications.you_are_all_caught_up"))
    );

    const boot = await page.evaluate(() => window.bootMarker);
    const initialCalls = addonCalls;
    for (const [tab, route] of [
      ["home", "/app"],
      ["profile", "/profile"],
      ["addons", "/addons/manage"],
      ["admin", "/admin"]
    ]) {
      const tabSelector = `[data-mobile-tab="${tab}"]`;
      await page.click(tabSelector);
      await page.waitForFunction(
        route => location.pathname === route && !document.body.classList.contains("page-loading"),
        {},
        route
      );
      // The URL changes before app:page-loaded updates the footer, and fast routes can skip the loader.
      await page.waitForSelector(tabSelector + "[aria-current]", { visible: true });
      assert.equal(await page.evaluate(() => window.bootMarker), boot, route + " must keep document");
      assert.equal(await page.$eval(tabSelector, el => el.getAttribute("aria-current")), "page");
      if (tab === "home") {
        const orderLink = '[data-user-quick-access] a[href="/shop?tab=orders"]';
        await page.click(orderLink);
        await page.waitForSelector('[data-shop-tab="orders"][aria-selected="true"]');
        assert.equal(new URL(page.url()).search, "?tab=orders");
        await page.waitForSelector('#kt_app_sidebar a[href="/shop"][aria-current="page"]');
        assert.equal(await page.$('#kt_app_sidebar a[href="/admin"][aria-current]'), null);
        assert.equal(await page.$$eval('link[data-app-core-style="web-ui"]', links => links.length), 1);
        assert.equal(await page.evaluate(() => window.bootMarker), boot);
      }
    }
    // Only management reads the legacy list; the dashboard uses its BFF.
    assert.equal(addonCalls - initialCalls, 1);
    await page.evaluate(() => window.dispatchEvent(new Event("addons:changed")));
    await page.waitForFunction(() => document.querySelector("[data-user-addons-submenu]"));
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(addonCalls - initialCalls, 2);

    for (const [lang, theme] of [
      ["vi", "light"],
      ["en", "dark"]
    ]) {
      await page.setCookie({ name: "lang", value: lang, url: base });
      await page.evaluate(theme => localStorage.setItem("data-bs-theme", theme), theme);
      await page.goto(base + "/", { waitUntil: "domcontentloaded" });
      assert.equal(await page.$eval("html", el => el.lang), lang);
      assert.equal(await page.$eval("html", el => el.dataset.bsTheme), theme);
      const actions = "[data-user-quick-access] a";
      assert.deepEqual(await page.$$eval(actions, links => links.map(link => link.getAttribute("href"))), [
        "/app",
        "/shop",
        "/shop?tab=orders",
        "/addons/manage"
      ]);
      for (const width of [320, 390, 1280]) {
        await page.setViewport({ width, height: 844 });
        const clipped = await page.$$eval(actions, async links => {
          await document.fonts.ready;
          return links
            .map(link => {
              const { left, right, height } = link.getBoundingClientRect();
              return { href: link.getAttribute("href"), left, right, height };
            })
            .filter(({ left, right, height }) => left < 0 || right > innerWidth || height < 44);
        });
        assert.deepEqual(clipped, [], `${lang} ${theme} at ${width}px`);
      }
    }
    await page.setViewport({ width: 390, height: 844 });
    await page.evaluateOnNewDocument(() => {
      const viewport = new EventTarget();
      Object.assign(viewport, { offsetTop: 0, scale: 1 });
      Object.defineProperty(window, "visualViewport", { value: viewport });
    });
    await page.goto(base + "/support/tickets/new", { waitUntil: "domcontentloaded" });
    const subject = '.ticket-compose input[type="text"]';
    const send = ".ticket-compose button[type=submit]";
    await page.waitForSelector(subject, { visible: true });
    await page.focus(subject);
    await page.evaluate(() => {
      window.visualViewport.height = document.documentElement.clientHeight - 260;
      window.visualViewport.dispatchEvent(new Event("resize"));
    });
    await page.waitForSelector(send + "[data-ticket-keyboard-action]");
    assert.ok(
      await page.$eval(send, button => {
        const rect = button.getBoundingClientRect();
        return (
          rect.bottom <= window.visualViewport.height &&
          rect.height >= 44 &&
          button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
        );
      })
    );
    await page.evaluate(() => {
      window.visualViewport.height = document.documentElement.clientHeight;
      window.visualViewport.dispatchEvent(new Event("resize"));
    });
    assert.equal(await page.$(send + "[data-ticket-keyboard-action]"), null);
    assert.equal(await page.$eval("[data-mobile-bottom-nav]", el => getComputedStyle(el).visibility), "visible");
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
