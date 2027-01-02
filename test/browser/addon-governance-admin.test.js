const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Addon = require("../../models/Addon");
const services = require("../../services");
const realtimeCluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test("P6 addon manager shows trust, budget and quarantine recovery on mobile", { timeout: 90000 }, async () => {
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_addon_governance_admin" });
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
      name: "P6 Browser Admin",
      username: "p6_browser_admin",
      email: "p6-browser-admin@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    await Addon.create({
      _id: "p6-browser-probe",
      manifest: {
        apiVersion: 1,
        id: "p6-browser-probe",
        name: "P6 Browser Probe",
        version: "1.0.0",
        core: ">=1.0.0 <2.0.0",
        description: "Quarantined P6 browser fixture",
        entry: "server.js",
        ui: "ui.js",
        access: "user",
        permissions: [],
        dataVersion: 1,
        dataCompatibility: [1],
        settings: []
      },
      digest: "a".repeat(64),
      enabled: false,
      trust: {
        source: "checksum",
        contentDigest: "b".repeat(64),
        allowNative: false
      },
      health: {
        status: "quarantined",
        consecutiveFailures: 3,
        failureCount: 3,
        quarantinedAt: new Date(),
        lastReason: "worker:fixture crash"
      },
      lastError: "addons.execution_failed"
    });

    const example = require("../../services/addons/example");
    const old = await example.manifest("process-probe");
    old.version = "0.9.0";
    old.native.execution = "in_process";
    old.mcp = { version: 1, tools: [{ name: "old_status", projection: "health" }] };
    await Addon.create({ _id: old.id, manifest: old, digest: "c".repeat(64), enabled: false });
    const archive = (await example(old.id)).toString("base64");
    services.realtime.init(server);
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    const session = await services.auth.createSession(admin, { get: () => "P6 browser", ip: "127.0.0.1" });
    await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });

    await page.goto(base + "/admin?tab=addons", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.textContent.includes("P6 Browser Probe"));
    await page.waitForNetworkIdle({ idleTime: 300 });

    const resources = await page.evaluate(() =>
      performance.getEntriesByType("resource").map(entry => new URL(entry.name).pathname)
    );
    assert.ok(resources.includes("/api/admin/assets/js/admin/addons.js"));
    assert.ok(resources.includes("/api/admin/assets/js/addon-manager.js"));
    assert.equal(new URL(page.url()).searchParams.get("tab"), "addons");

    const text = await page.evaluate(() => document.body.textContent);
    assert.match(text, /Cách ly|Quarantined/i);
    assert.match(text, /Checksum tin cậy|Trusted checksum/i);
    assert.match(text, /Giới hạn|Budget/i);
    assert.match(text, /Kiểm tra & khôi phục|Validate & recover/i);

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    const layout = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      bodyWidth: document.body.scrollWidth,
      hasRecovery: [...document.querySelectorAll("button")].some(button =>
        /Kiểm tra & khôi phục|Validate & recover/i.test(button.textContent)
      )
    }));
    assert.ok(layout.bodyWidth <= layout.viewport + 1);
    assert.equal(layout.hasRecovery, true);
    for (const lang of ["vi", "en"]) {
      await page.setCookie({ name: "lang", value: lang, url: base });
      await page.goto(base + "/admin?tab=addons", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() =>
        [...document.querySelectorAll("button")].some(b => b.textContent === App.t("frontend.r6.report"))
      );
      await page.evaluate(() =>
        [...document.querySelectorAll("button")].find(b => b.textContent === App.t("frontend.r6.report")).click()
      );
      await page.waitForFunction(() => document.querySelector("#addon-compatibility-report tbody tr"));
      const report = await page.evaluate(() => ({
        text: document.querySelector("#addon-compatibility-report").textContent,
        mode: App.t("frontend.r6.mode_worker"),
        viewport: document.documentElement.clientWidth,
        width: document.body.scrollWidth
      }));
      assert.ok(report.text.includes("p6-browser-probe") && report.text.includes(report.mode));
      assert.ok(!report.text.includes("frontend.r6."));
      assert.ok(report.width <= report.viewport + 1);

      // Upload a real ZIP with only the execution and MCP declarations changed.
      await page.$eval(
        'input[accept=".zip,application/zip"]',
        (input, encoded) => {
          const files = new DataTransfer();
          const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
          files.items.add(new File([bytes], "probe.zip", { type: "application/zip" }));
          input.files = files.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        },
        archive
      );
      await page.waitForFunction(() => document.body.innerText.includes("old_status (health)"));
      const preview = await page.evaluate(() => {
        const text = document.querySelector('input[accept=".zip,application/zip"]').closest("details").innerText;
        return {
          text,
          modes: ["frontend.r6.mode_in_process", "frontend.r6.mode_process"].every(key => text.includes(App.t(key))),
          width: document.documentElement.scrollWidth - innerWidth
        };
      });
      assert.equal(preview.modes, true);
      assert.match(preview.text, lang === "vi" ? /không có công cụ/ : /no tools/);
      assert.doesNotMatch(preview.text, /frontend\.|undefined/);
      assert.ok(preview.width <= 1);
    }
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
