"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services"),
  capacity = require("../../services/adminCapacity"),
  { sessionCookies } = require("../helpers/core-client");
const uri = process.env.VPS_DISK_TEST_MONGO_URI;
if (uri && !/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/vps_disk_test$/.test(uri))
  throw new Error("dedicated_loopback_database_required");
test(
  "Capacity shows accurate, partial and stale disk measurements without starting cleanup",
  { skip: !uri, timeout: 360000 },
  async t => {
    await mongoose.connect(uri);
    let server, browser;
    const errors = [],
      writes = [];
    const GiB = 2 ** 30;
    let mode;
    t.mock.method(capacity, "snapshot", async () => ({
      policy: { noAutomaticCleanup: true },
      items: [
        {
          host: { id: "primary", slot: 0, label: "Fixture VPS", environment: "test" },
          state: mode === "stale" ? "stale" : "available",
          data: {
            mounts: [{ state: "available", data: { availableBytes: 19 * GiB, usedPercent: 81 } }],
            diskUsage: {
              measuredAt: new Date().toISOString(),
              inventory: true,
              state: "available",
              disks: [
                {
                  id: "fixture-01",
                  root: true,
                  capacity: 100 * GiB,
                  free: 19 * GiB,
                  used: 81 * GiB,
                  other: 50 * GiB,
                  partial: mode === "partial",
                  groups: { files: { logical: 32 * GiB, allocated: 31 * GiB, partial: mode === "partial" } },
                  day:
                    mode === "partial"
                      ? null
                      : { at: Math.floor(Date.now() / 1000) - 86400, used: GiB, groups: { files: GiB } },
                  week: null
                }
              ]
            }
          }
        }
      ]
    }));
    try {
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      const admin = await require("../../models/User").create({
        name: "Disk browser",
        username: "disk_test",
        email: "disk_test@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await services.config.set("site_url", base, "string", "", true);
      services.realtime.init(server);
      const token = (await services.auth.createSession(admin, { get: () => "Capacity browser", ip: "127.0.0.1" }))
          .token,
        cookies = await sessionCookies(base, token);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: [
          "--disable-gpu",
          "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
          "--disable-dev-shm-usage",
          "--no-sandbox"
        ]
      });
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            mode = width === 320 ? "partial" : width === 390 ? "stale" : "normal";
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 900 });
            await context.setCookie(...cookies, { name: "lang", value: lang, url: base });

            page.on("request", req => {
              const url = new URL(req.url());
              if (url.pathname.includes("/operations/hosts/") && req.method() !== "GET") writes.push(url.pathname);
            });
            await page.goto(base + "/admin?tab=core&coreTab=vpsCapacity&lang=" + lang, {
              waitUntil: "domcontentloaded"
            });

            await page.waitForFunction(() =>
              [...document.querySelectorAll("[data-operations-tool=capacity] button")].some(
                b => b.textContent === App.t("admin_ops.usage_open")
              )
            );
            await page.evaluate(theme => {
              document.documentElement.setAttribute("data-bs-theme", theme);
              [...document.querySelectorAll("[data-operations-tool=capacity] button")]
                .find(b => b.textContent === App.t("admin_ops.usage_open"))
                .click();
            }, theme);
            await page.waitForSelector("[data-disk-group=files]", { visible: true });
            const result = await page.evaluate(() => {
              const panel = document.querySelector("[data-disk-usage]"),
                group = panel.querySelector("[data-disk-group=files]");
              return {
                label: App.t("admin_ops.usage_files"),
                text: panel.innerText,
                group: group.innerText,
                partial: group.innerText.includes(App.t("admin_ops.usage_partial")),
                stale: panel.innerText.includes(App.t("admin_ops.usage_stale")),
                overflow: panel.scrollWidth - panel.clientWidth,
                preview: panel.innerText.includes(App.t("admin_ops.cleanup_preview"))
              };
            });
            assert.equal(result.label, lang === "vi" ? "Tệp và dữ liệu addon" : "Files and addon data");
            assert.match(result.group, /31\.00 GiB/);
            assert.match(result.group, /32\.00 GiB/);
            assert.equal(result.group.includes("+1.00 GiB"), mode !== "partial");
            assert.equal(result.partial, mode === "partial");
            assert.equal(result.stale, mode === "stale");
            assert.equal(result.preview, mode !== "stale");
            assert.doesNotMatch(result.text, /admin_ops\.|undefined|NaN/);
            assert.ok(result.overflow <= 1, JSON.stringify({ theme, lang, width, overflow: result.overflow }));
            await context.close();
          }
      assert.deepEqual(errors, []);
      assert.deepEqual(writes, []);
    } finally {
      await browser?.close();
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.disconnect();
    }
  }
);
