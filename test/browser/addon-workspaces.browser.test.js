"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const path = require("node:path");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { sessionCookies } = require("../helpers/core-client");

const uri = process.env.ADDON_WORKSPACE_MONGO_URI;
const ids = [
  "ai-voice-studio",
  "osint",
  "personal-notes",
  "url-shortener",
  "telegram-bot",
  "banking",
  "domain-network",
  "website-monitor",
  "media-studio",
  "api-tools",
  "website-inspector",
  "website-crawler",
  "quick-share",
  "internet-toolbox"
];

async function checkWidth(page, label) {
  const dimensions = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // Allow the Metronic sidebar to finish its breakpoint transition before measuring.
    const transitions = document
      .getAnimations()
      .filter(
        animation =>
          animation instanceof CSSTransition &&
          ["width", "padding-left", "margin-left", "transform", "left"].includes(animation.transitionProperty)
      );
    await Promise.allSettled(transitions.map(animation => animation.finished));
    const area = document.querySelector(".tool-space");
    return {
      viewport: innerWidth,
      page: document.documentElement.scrollWidth,
      content: area.scrollWidth,
      width: area.clientWidth,
      styled: getComputedStyle(area).getPropertyValue("--tool-ink").trim().length > 0
    };
  });
  assert.ok(dimensions.styled, label + " missing addon styles");
  assert.ok(
    dimensions.page <= dimensions.viewport + 1 && dimensions.content <= dimensions.width + 1,
    label + " " + JSON.stringify(dimensions)
  );
}

async function exercise(page, id, label) {
  if (await page.$(".tool-picker")) {
    const buttons = await page.$$(".tool-picker [role=tab]");
    assert.ok(buttons.length >= 2);
    for (const button of buttons) {
      const folded = await page.$(".tool-picker:not(.tool-expanded) .tool-chooser");
      if (folded && (await folded.isVisible())) await folded.click();
      await button.click();
      await page.waitForSelector("[data-composite-host]:not([aria-busy]) [data-addon-mount] > *", { timeout: 9000 });
      assert.equal(await button.evaluate(element => element.getAttribute("aria-selected")), "true");
      await checkWidth(page, label + " " + (await button.evaluate(element => element.textContent)));
    }
  }
  if (id === "personal-notes" || id === "url-shortener") {
    await page.waitForSelector(".tool-filter input", { visible: true });
    await page.type(".tool-filter input", "da nang");
    assert.equal(await page.$eval(".tool-count", el => el.textContent), "1 / 1");
    await page.select(".tool-filter select", "protected");
    assert.equal(await page.$eval(".tool-count", el => el.textContent), "0 / 1");
    await page.click(".tool-filter button");
    assert.equal(await page.$eval(".tool-count", el => el.textContent), "1 / 1");
    await checkWidth(page, label);
  }
  if (id === "banking") {
    await page.click("[aria-controls=bank-transfer]");
    assert.equal(await page.evaluate(() => document.activeElement.id), "bank-transfer");
  }
  if (id === "website-crawler") {
    await page.click(".tool-settings summary");
    await page.waitForSelector("#crawler-method", { visible: true });
  }
  if (id === "internet-toolbox") {
    await page.waitForSelector("[data-favorite]");
    await page.click("[data-favorite]");
    await page.select(".tool-filter select", "favorites");
    assert.equal(await page.$$eval(".tool-item", els => els.length), 1);
    await page.type(".tool-filter input", "missing-query-012345");
    await page.waitForSelector(".tool-status");
    await page.click(".tool-filter button");
    assert.ok(await page.$(".tool-item"));
  }
  if (id === "osint" || id === "telegram-bot") {
    for (const tab of await page.$$(".tool-nav [role=tab]")) {
      await tab.click();
      await page.waitForFunction(el => el.getAttribute("aria-selected") === "true", { timeout: 4000 }, tab);
      await checkWidth(page, label);
    }
  }
}

test(
  "14 installed addon workspaces, tab navigation and responsive themes",
  { skip: !uri && "requires isolated addon workspace MongoDB", timeout: 420000 },
  async () => {
    assert.equal(uri, "mongodb://127.0.0.1:37484/app_ci_addon_workspaces?replicaSet=addon-ui-rs&directConnection=true");
    const prevRoot = process.env.ADDON_ROOT,
      prevUrl = process.env.APP_URL;
    // Resolve native packages from this checkout, without using a global NODE_PATH.
    const root = await fs.mkdtemp(path.resolve(__dirname, "../../.addon-workspaces-"));
    const oldSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
    process.env.ADDON_ROOT = root;
    const services = require("../../services"),
      User = require("../../models/User"),
      Config = require("../../models/Config"),
      manager = require("../../services/addons/manager"),
      example = require("../../services/addons/example"),
      pkg = require("../../services/addons/package"),
      governance = require("../../services/addons/governance");
    let browser, server;
    try {
      await mongoose.connect(uri, { dbName: "app_ci_addon_workspaces_" + process.pid, serverSelectionTimeoutMS: 6000 });
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false },
        { key: "site_url", type: "string", value: base }
      ]);
      await services.config.load();
      await require("../../services/addons/limits").refresh();
      services.realtime.init(server);
      const admin = await User.create({
        name: "Workspace QA",
        username: "workspace_qa",
        email: "addon-ui@example.invalid",
        role: "admin",
        passwordHash: "unused",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(admin, { get: () => "workspace QA", ip: "127.0.0.1" });
      for (const id of ids) {
        const archive = await example(id);
        const parsed = await pkg.inspect(archive);
        const approval = governance.capabilityDiff(null, parsed.manifest).fingerprint;
        await manager.install(
          { archive: archive.toString("base64"), digest: parsed.digest, capabilityApproval: approval },
          admin._id
        );
        await manager.enabled(id, true);
      }
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        protocolTimeout: 15000,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-background-timer-throttling"]
      });
      const failures = [];
      for (const lang of ["vi", "en"])
        for (const id of ids) {
          const context = await browser.createBrowserContext(),
            page = await context.newPage(),
            errors = [];
          console.log("Checking", id, lang);
          page.setDefaultTimeout(9000);
          page.on("error", error => errors.push(error.message));
          page.on("pageerror", error => errors.push(error.message));
          page.on("response", response => {
            if (/\/(ui\.js|tool-space\.css)(\?|$)/.test(response.url()) && response.status() >= 400)
              errors.push(response.status() + " " + response.url());
          });
          try {
            require("../../middleware/rateLimit").reset();
            await page.bringToFront();
            await page.setViewport({ width: 390, height: 844 });
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            const response = await page.goto(base + "/addons/" + id, { waitUntil: "load", timeout: 30000 });
            assert.equal(response.status(), 200);
            await page.waitForSelector(".tool-space", { visible: true });
            await page.waitForNetworkIdle({ idleTime: 170, timeout: 5000 }).catch(() => {});
            if (lang === "vi" && (id === "personal-notes" || id === "url-shortener")) {
              await page.evaluate(async key => {
                const fields =
                  key === "personal-notes"
                    ? { text: "Test", images: [] }
                    : { targetUrl: "https://example.com/test", slug: "test-ui-14" };
                const { data } = await App.request("/api/addons/" + key + "/run", {
                  method: "POST",
                  body: { action: "save", title: "Đà Nẵng", passwordMode: "keep", ...fields }
                });
                if (data?.error) throw new Error(data.error);
              }, id);
              await page.reload({ waitUntil: "load" });
            }
            if (id === "personal-notes" || id === "url-shortener")
              await page.waitForSelector(".tool-filter input", { visible: true });
            assert.equal(await page.$eval(".addon-workspace", el => el.dataset.lang), lang);
            for (const width of [390, 1280, 320]) {
              await page.setViewport({ width, height: 840 });
              await page.mouse.move(width - 45, 110);
              if (width === 1280)
                await page.waitForFunction(() => {
                  const sidebar = document.querySelector(".app-sidebar");
                  const area = document.querySelector(".tool-space").getBoundingClientRect();
                  return !sidebar || sidebar.getBoundingClientRect().right <= area.x + 1;
                });
              await page
                .waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, { timeout: 2500 })
                .catch(() => {});
              for (const theme of ["light", "dark"]) {
                await page.evaluate(value => document.documentElement.setAttribute("data-bs-theme", value), theme);
                await checkWidth(page, [id, lang, width, theme].join(" "));
                if (
                  process.env.ADDON_SCREEN_DIR &&
                  lang === "vi" &&
                  ((width === 390 && theme === "light") || (width === 1280 && theme === "dark"))
                ) {
                  await page.screenshot({
                    path: path.join(process.env.ADDON_SCREEN_DIR, id + "-" + width + ".jpg"),
                    quality: 76
                  });
                }
              }
            }
            await exercise(page, id, id + " " + lang);
            assert.deepEqual(errors, []);
          } catch (error) {
            const diagnostic = await page
              .evaluate(() => document.querySelector(".tool-space")?.innerText.slice(0, 160) || document.title)
              .catch(() => "");
            failures.push([id, lang, error.message, errors, diagnostic]);
            console.error("FAILED", failures.at(-1));
          } finally {
            await context.close();
          }
        }
      assert.deepEqual(failures, []);
    } finally {
      await browser?.close();
      await require("../../services/addons/native").stop();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
      if (oldSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = oldSecret;
      if (prevRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = prevRoot;
      if (prevUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevUrl;
    }
  }
);
