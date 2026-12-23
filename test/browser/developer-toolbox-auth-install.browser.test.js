"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { ZipFile } = require("yazl");
const uri = process.env.TOOLBOX_BROWSER_MONGO_URI || "";
const isolated = uri === "mongodb://127.0.0.1:37441/ismd5_toolbox_browser?replicaSet=dt-ui-rs&directConnection=true";

async function fixtureUpgradeArchive() {
  const pkg = require("../../services/addons/package");
  const example = require("../../services/addons/example");
  const parsed = await pkg.inspect(await example("developer-toolbox"));
  const zip = new ZipFile();
  const parts = [];
  const bytes = new Promise((resolve, reject) => {
    zip.outputStream.on("data", chunk => parts.push(chunk));
    zip.outputStream.once("end", () => resolve(Buffer.concat(parts)));
    zip.outputStream.once("error", reject);
  });
  for (const [name, content] of parsed.files) {
    if (name === "addon.json") {
      const manifest = JSON.parse(content.toString("utf8"));
      manifest.version = "2.8.1";
      zip.addBuffer(Buffer.from(JSON.stringify(manifest)), name);
    } else zip.addBuffer(content, name);
  }
  zip.end();
  return bytes;
}

test(
  "authenticated admin browser installs, enables, exercises P2 and upgrades Developer Toolbox",
  { skip: !isolated && "requires disposable loopback-only toolbox browser MongoDB", timeout: 90000 },
  async () => {
    const prevRoot = process.env.ADDON_ROOT;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "toolbox-browser-install-"));
    process.env.ADDON_ROOT = root;
    const createApp = require("../../app");
    const User = require("../../models/User");
    const Config = require("../../models/Config");
    const Addon = require("../../models/Addon");
    const services = require("../../services");
    let server, browser;
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
      await mongoose.connection.dropDatabase();
      server = createApp().listen(0, "127.0.0.1");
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
        name: "Developer Toolbox Browser QA",
        username: "toolbox_browser_qa",
        email: "toolbox-browser-qa@example.invalid",
        passwordHash: "fixture-unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: [
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--use-fake-ui-for-media-stream",
          "--use-fake-device-for-media-stream"
        ]
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844 });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const token = (
        await services.auth.createSession(admin, {
          get: () => "isolated browser QA",
          ip: "127.0.0.1"
        })
      ).token;
      await page.setCookie(...(await sessionCookies(base, token)), {
        name: "lang",
        value: "vi",
        url: base
      });

      const response = await page.goto(base + "/addons/examples", { waitUntil: "domcontentloaded" });
      assert.equal(response.status(), 200);
      assert.equal(response.headers()["permissions-policy"], "camera=(), microphone=(), geolocation=()");
      const card = 'article[data-search*="developer-toolbox"]';
      await page.waitForSelector(card + " button.btn-primary", { timeout: 20000 });
      assert.equal(await Addon.exists({ _id: "developer-toolbox" }), null);
      await page.$eval(card + " button.btn-primary", element => element.click());
      await page.waitForFunction(
        selector => {
          const item = document.querySelector(selector);
          return (
            item &&
            item.querySelector('input[type="checkbox"]:not(:disabled)') &&
            item.querySelector("button.btn-light:disabled")
          );
        },
        { timeout: 30000 },
        card
      );
      const installed = await Addon.findById("developer-toolbox").lean();
      assert.equal(installed.manifest.version, "2.8.0");
      assert.equal(installed.manifest.display.assets.length, 35);
      assert.equal(installed.enabled, false);
      await page.$eval(card + ' input[type="checkbox"]', element => element.click());
      await page.waitForFunction(
        selector => document.querySelector(selector + ' input[type="checkbox"]')?.checked,
        { timeout: 15000 },
        card
      );
      // DOM switch updates optimistically; confirm persisted state as well.
      for (let i = 0; i < 50; i++) {
        if ((await Addon.findById("developer-toolbox").lean())?.enabled) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal((await Addon.findById("developer-toolbox").lean()).enabled, true);
      const pageResponse = await page.goto(base + "/addons/developer-toolbox", {
        waitUntil: "domcontentloaded"
      });
      assert.equal(pageResponse.status(), 200);
      assert.equal(pageResponse.headers()["permissions-policy"], "camera=(self), microphone=(self), geolocation=()");
      await page.waitForSelector('[data-addon-page="developer-toolbox"]', { timeout: 20000 });
      await page.waitForFunction(() => document.querySelectorAll("[data-tool-id]").length === 89, { timeout: 20000 });
      await page.waitForFunction(() => {
        const catalog = document.querySelector(".dt-catalog-controls");
        return catalog && getComputedStyle(catalog).display === "none";
      });
      const liveAssets = await page.evaluate(() =>
        performance.getEntriesByType("resource").map(item => new URL(item.name).pathname)
      );
      assert.ok(liveAssets.includes("/api/addons/developer-toolbox/ui.js"));
      assert.ok(liveAssets.includes("/api/addons/developer-toolbox/assets/assets/workbench.js"));
      assert.ok(liveAssets.includes("/api/addons/developer-toolbox/assets/assets/workbench.css"));

      // Validate P2 lazy dictionary assets through the *installed* addon route.
      const samplePassword = "password123";
      let sampleOtpSecret = "";
      const secretLeaks = [];
      page.on("request", request => {
        const sent = request.url() + " " + (request.postData() || "");
        if ([samplePassword, sampleOtpSecret].some(value => value && sent.includes(value))) {
          secretLeaks.push(request.url());
        }
      });
      await page.$eval('[data-tool-id="password-strength"]', el => el.click());
      await page.waitForSelector('[data-addon-page="password-strength"] input[type="password"]', {
        timeout: 20000
      });
      await page.$eval(
        '[data-addon-page="password-strength"] input[type="password"]',
        (el, value) => {
          el.value = value;
        },
        samplePassword
      );
      await page.$eval('[data-addon-page="password-strength"] button.btn-primary', el => el.click());
      await page.waitForFunction(
        () => {
          const value = document.querySelector('[data-addon-page="password-strength"] textarea[readonly]')?.value;
          return value && value.includes('"score"');
        },
        { timeout: 25000 }
      );
      assert.equal(
        await page.$eval('[data-addon-page="password-strength"] input[type="password"]', el => el.type),
        "password"
      );
      const estimate = JSON.parse(
        await page.$eval('[data-addon-page="password-strength"] textarea[readonly]', el => el.value)
      );
      assert.ok(estimate.score <= 1, "common password should be identified as weak");
      const passwordAssets = await page.evaluate(() =>
        performance.getEntriesByType("resource").map(item => new URL(item.name).pathname)
      );
      assert.ok(passwordAssets.includes("/api/addons/developer-toolbox/assets/assets/p2-strength-data-a.js"));
      assert.ok(passwordAssets.includes("/api/addons/developer-toolbox/assets/assets/p2-strength-data-b.js"));
      assert.deepEqual(secretLeaks, [], "sensitive password was sent by a browser request");

      // Verify that the generated Base32 OTP secret is masked, local-only,
      // and erased from its detached input after switching Workbench tabs.
      await page.$eval('[data-tool-id="otp-generator"]', el => el.click());
      await page.waitForSelector('[data-addon-page="otp-generator"] input[type="password"]', {
        timeout: 15000
      });
      await page.$eval('[data-addon-page="otp-generator"] button.btn-light-primary', el => el.click());
      sampleOtpSecret = await page.$eval('[data-addon-page="otp-generator"] input[type="password"]', el => el.value);
      assert.match(sampleOtpSecret, /^[A-Z2-7]{32}$/);
      await page.evaluate(() => {
        window.__qaDetachedOtpInput = document.querySelector(
          '[data-addon-page="otp-generator"] input[type="password"]'
        );
      });
      await page.$eval('[data-addon-page="otp-generator"] button.btn-primary', el => el.click());
      await page.waitForFunction(
        () => {
          const value = document.querySelector('[data-addon-page="otp-generator"] textarea[readonly]')?.value;
          return value && value.includes('"code"');
        },
        { timeout: 15000 }
      );
      const otpResult = JSON.parse(
        await page.$eval('[data-addon-page="otp-generator"] textarea[readonly]', el => el.value)
      );
      assert.match(otpResult.code, /^\d{6}$/);

      await page.$eval('[data-tool-id="qr-code"]', el => el.click());
      await page.waitForFunction(
        () =>
          Boolean(
            window.__qaDetachedOtpInput &&
            !window.__qaDetachedOtpInput.isConnected &&
            window.__qaDetachedOtpInput.value === ""
          ),
        { timeout: 10000 }
      );
      const persistsSecrets = await page.evaluate(
        ({ samplePassword, sampleOtpSecret }) => {
          const storages = [localStorage, sessionStorage];
          return storages.some(store =>
            Array.from({ length: store.length }, (_, i) => store.key(i)).some(key =>
              [key, store.getItem(key)].some(
                value => value && (value.includes(samplePassword) || value.includes(sampleOtpSecret))
              )
            )
          );
        },
        { samplePassword, sampleOtpSecret }
      );
      assert.equal(persistsSecrets, false, "test secrets must not be stored in browser storage");
      assert.deepEqual(secretLeaks, [], "password or OTP secret leaked to a request");
      await page.waitForSelector('[data-addon-page="qr-code"] button.btn-primary', { timeout: 15000 });
      await page.$eval('[data-addon-page="qr-code"] button.btn-primary', el => el.click());
      await page.waitForSelector('[data-addon-page="qr-code"] img[alt="Generated QR Code"]', {
        timeout: 15000
      });
      const qrOutput = await page.$eval('[data-addon-page="qr-code"] textarea[readonly]', el => el.value);
      assert.match(qrOutput, /<svg/);
      assert.ok(qrOutput.length > 100);

      // Simulated camera only: no physical camera or microphone access on the lab.
      await page.$eval('[data-tool-id="camera-recorder"]', el => el.click());
      await page.waitForSelector('[data-addon-page="camera-recorder"] button.btn-primary', {
        timeout: 15000
      });
      await page.$eval('[data-addon-page="camera-recorder"] button.btn-primary', el => el.click());
      await page
        .waitForFunction(
          () =>
            document
              .querySelector('[data-addon-page="camera-recorder"] p[role="status"]')
              ?.textContent.includes("Đang ghi hình"),
          { timeout: 7000 }
        )
        .catch(async error => {
          const details = await page.evaluate(() => ({
            status: document.querySelector('[data-addon-page="camera-recorder"] p[role="status"]')?.textContent,
            statusCount: document.querySelectorAll('[data-addon-page="camera-recorder"] p[role="status"]').length,
            mediaDevices: Boolean(navigator.mediaDevices?.getUserMedia),
            recorder: typeof MediaRecorder,
            secureContext: isSecureContext,
            active: document.querySelector('[data-addon-page="camera-recorder"] button.btn-primary')?.disabled
          }));
          throw new Error("Camera start failed: " + JSON.stringify(details) + "; " + error.message);
        });
      await new Promise(resolve => setTimeout(resolve, 1400));
      await page.$eval('[data-addon-page="camera-recorder"] button.btn-light-danger', el => el.click());
      await page.waitForFunction(
        () => document.querySelector('[data-addon-page="camera-recorder"] button.btn-light')?.disabled === false,
        { timeout: 15000 }
      );
      assert.equal(await page.$eval('[data-addon-page="camera-recorder"] video', el => el.srcObject), null);

      await page.$eval('[data-tool-id="pdf-signature-checker"]', el => el.click());
      await page.waitForSelector('[data-addon-page="pdf-signature-checker"] input[type="file"]', {
        timeout: 15000
      });
      const notice = await page.$eval('[data-addon-page="pdf-signature-checker"] p.small', el => el.textContent);
      assert.match(notice, /KHÔNG xác minh|Does NOT validate/i);

      // Browser UI upgrade: manual ZIP route, checksum/native trust approval, history + backup.
      const syntheticZip = path.join(root, "developer-toolbox-2.8.1-qa.zip");
      await fs.writeFile(syntheticZip, await fixtureUpgradeArchive());
      const managerPage = await page.goto(base + "/admin?tab=addons", {
        waitUntil: "domcontentloaded"
      });
      assert.equal(managerPage.status(), 200);
      const installer = "div.border.rounded.p-5.mb-6";
      const input = await page.waitForSelector(installer + ' input[type="file"]', { timeout: 20000 });
      await page.click("details:has(" + installer + ") > summary");
      await input.uploadFile(syntheticZip);
      await page.$eval(installer + ' input[type="file"]', el =>
        el.parentElement.dispatchEvent(new CustomEvent("ui:files-changed"))
      );
      await page.waitForFunction(
        selector => {
          const element = document.querySelector(selector);
          return (
            element?.textContent.includes("Developer Toolbox · 2.8.1") &&
            Boolean(element?.querySelector("button.btn-primary"))
          );
        },
        { timeout: 25000 },
        installer
      );
      await page.$$eval(installer + ' input[type="checkbox"]', checkboxes => {
        for (const checkbox of checkboxes) checkbox.click();
      });
      const installResponse = page.waitForResponse(
        response => response.url().endsWith("/api/admin/addons/install") && response.request().method() === "POST",
        { timeout: 30000 }
      );
      await page.$eval(installer + " button.btn-primary", el => el.click());
      const updateResponse = await installResponse;
      assert.equal(updateResponse.status(), 200, "browser ZIP update must complete successfully");
      // After the actual successful HTTP response, assert persisted version and backup.
      for (let i = 0; i < 150; i++) {
        if ((await Addon.findById("developer-toolbox").lean())?.manifest.version === "2.8.1") break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const upgraded = await Addon.findById("developer-toolbox").lean();
      assert.equal(upgraded.manifest.version, "2.8.1");
      assert.equal(upgraded.enabled, true);
      assert.equal(upgraded.history.at(-1).manifest.version, "2.8.0");
      assert.ok(upgraded.lastBackup);
      await fs.access(path.join(root, "backups", upgraded.lastBackup));
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser?.close().catch(() => {});
      services.realtime.close();
      await require("../../services/realtimeCluster")
        .stop()
        .catch(() => {});
      await require("../../services/cache")
        .stop()
        .catch(() => {});
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await require("../../services/addons/native")
        .stop()
        .catch(() => {});
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
      if (prevRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = prevRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
