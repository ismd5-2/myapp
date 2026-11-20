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

test("Disaster Recovery Center deep-links, lazy-loads and stays usable on mobile", { timeout: 90000 }, async () => {
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_disaster_recovery_admin" });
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
      { key: "site_language", value: "vi", type: "string" }
    ]);
    await services.config.load();

    const admin = await User.create({
      name: "DR Browser Admin",
      username: "dr_browser_admin",
      email: "dr-browser-admin@example.invalid",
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
    const session = await services.auth.createSession(admin, {
      get: () => "DR browser",
      ip: "127.0.0.1"
    });
    await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });

    await page.goto(base + "/admin?tab=backups", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() =>
      [...document.querySelectorAll("h2,h3")].some(element => element.textContent.trim() === "Disaster Recovery")
    );
    await page.waitForNetworkIdle({ idleTime: 300 });

    const resources = await page.evaluate(() =>
      performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname)
    );
    assert.ok(resources.includes("/api/admin/assets/js/admin/system.js"));
    assert.ok(resources.includes("/api/admin/assets/js/admin-operations.js"));
    assert.equal(new URL(page.url()).searchParams.get("tab"), "backups");

    const metrics = await page.$$eval(".card .fs-4.fw-bold", nodes => nodes.map(node => node.textContent.trim()));
    assert.ok(metrics.some(value => /24h/i.test(value)));
    assert.ok(metrics.some(value => /120m/i.test(value)));
    const recoveryText = await page.$eval("body", element => element.textContent);
    assert.match(recoveryText, /RTO toàn dịch vụ: chưa đo/);
    assert.match(recoveryText, /Chưa xác nhận lưu khóa ngoài VPS/);
    assert.match(recoveryText, /Chưa cấu hình backup ngoài VPS/);

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    const layout = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      bodyWidth: document.body.scrollWidth,
      hasDrillAction: [...document.querySelectorAll("button")].some(button =>
        /Diễn tập|Run drill/.test(button.textContent)
      )
    }));
    assert.ok(layout.bodyWidth <= layout.viewport + 1);
    assert.equal(layout.hasDrillAction, true);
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
