const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const realtimeCluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

async function assertNoHorizontalOverflow(page) {
  // Responsive shell transitions and lazy fonts can finish after setViewport.
  // A persistent overflow still fails, with enough geometry to locate its owner.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page
    .waitForFunction(() => document.body.scrollWidth - document.documentElement.clientWidth <= 1, { timeout: 5000 })
    .catch(() => {});
  const layout = await page.evaluate(() => ({
    overflow: document.body.scrollWidth - document.documentElement.clientWidth,
    offenders: [...document.querySelectorAll("body *")]
      .filter(el => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
      .slice(0, 12)
      .map(el => ({
        tag: el.tagName,
        id: el.id,
        className: el.className,
        right: el.getBoundingClientRect().right
      }))
  }));
  assert.ok(layout.overflow <= 1, JSON.stringify(layout));
}

test("P7 browser matrix covers auth, admin, theme, i18n and mobile layout", { timeout: 90000 }, async () => {
  await mongoose.connect(process.env.MONGO_URI, {
    dbName: "app_ci_release_smoke_browser"
  });
  await mongoose.connection.dropDatabase();
  const server = createApp().listen(0, "127.0.0.1");
  let browser;
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://localhost:" + server.address().port;
    await Config.init();
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "single_login_session", value: false, type: "boolean" },
      { key: "site_url", value: base, type: "string" },
      { key: "site_language", value: "vi", type: "string" },
      { key: "site_theme", value: "system", type: "string" }
    ]);
    await services.config.load();

    const admin = await User.create({
      name: "P7 Browser Admin",
      username: "p7_browser_admin",
      email: "p7-browser-admin@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    services.realtime.init(server);

    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));

    await page.setViewport({ width: 390, height: 844 });
    await page.setCookie({ name: "lang", value: "vi", url: base });
    const fontHosts = new Set();
    const trackFonts = request => {
      const url = new URL(request.url());
      if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") fontHosts.add(url.hostname);
    };
    page.on("request", trackFonts);
    assert.equal((await page.goto(base + "/", { waitUntil: "domcontentloaded" })).status(), 200);
    const fonts = await page.evaluate(async () => {
      const regular = await document.fonts.load('400 16px "Inter"', "Welcome");
      const bold = await document.fonts.load('700 16px "Inter"', "Tiếng Việt");
      return {
        bodyFont: getComputedStyle(document.body).fontFamily,
        latin: regular.some(font => font.status === "loaded"),
        vietnamese: bold.some(font => font.status === "loaded" && font.unicodeRange.includes("1EA0-1EF9")),
        files: performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname)
      };
    });
    page.off("request", trackFonts);
    assert.equal(fontHosts.size, 0);
    assert.match(fonts.bodyFont, /\bInter\b/);
    assert.equal(fonts.latin, true);
    assert.equal(fonts.vietnamese, true);
    assert.ok(fonts.files.includes("/fonts/inter-5.2.8/inter-vietnamese-wght-normal.woff2"));
    await assertNoHorizontalOverflow(page);

    await page.setViewport({ width: 1440, height: 900 });
    await page.setCookie({ name: "lang", value: "vi", url: base });
    await page.goto(base + "/auth/login", { waitUntil: "networkidle0" });
    let publicState = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      overflow: document.body.scrollWidth - document.documentElement.clientWidth,
      title: document.querySelector("[data-login-title]")?.textContent.trim()
    }));
    assert.equal(publicState.lang, "vi");
    assert.ok(publicState.title);
    assert.ok(publicState.overflow <= 1);

    await page.evaluate(() => localStorage.setItem("data-bs-theme", "dark"));
    await page.reload({ waitUntil: "domcontentloaded" });
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-bs-theme")), "dark");

    await page.setCookie({ name: "lang", value: "en", url: base });
    await page.reload({ waitUntil: "domcontentloaded" });
    assert.equal(await page.evaluate(() => document.documentElement.lang), "en");

    await page.setViewport({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await assertNoHorizontalOverflow(page);

    const session = await services.auth.createSession(admin, {
      get: () => "P7 browser",
      ip: "127.0.0.1"
    });
    await page.setCookie(...(await sessionCookies(base, session.token)), {
      name: "lang",
      value: "vi",
      url: base
    });
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(base + "/admin?tab=release-smoke", {
      waitUntil: "domcontentloaded"
    });
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("h2")].some(element => element.textContent.includes("Provider & Release Smoke")),
      { timeout: 10000 }
    );
    const resources = await page.evaluate(() =>
      performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname)
    );
    assert.ok(resources.includes("/api/admin/assets/js/admin/system.js"));
    assert.ok(resources.includes("/api/admin/assets/js/release-smoke.js"));
    assert.equal(new URL(page.url()).searchParams.get("tab"), "release-smoke");
    await page.waitForFunction(
      () => document.querySelector("[data-admin-root]")?.dataset.adminView === "release-smoke",
      { timeout: 10000 }
    );

    await page.setViewport({ width: 390, height: 844 });
    await assertNoHorizontalOverflow(page);
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser?.close();
    services.realtime.close();
    await realtimeCluster.stop();
    await cache.stop();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
});
