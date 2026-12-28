"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  Addon = require("../../models/Addon"),
  example = require("../../services/addons/example"),
  { sessionCookies } = require("../helpers/core-client");
const uri = process.env.ADDON_METRICS_TEST_MONGO_URI;
if (uri && !/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/addon_metrics_test$/.test(uri))
  throw new Error("dedicated_loopback_database_required");
test(
  "Administrator reads isolated addon metrics and retries on mobile and desktop",
  { skip: !uri, timeout: 360000 },
  async () => {
    await mongoose.connect(uri);
    let server, browser;
    const errors = [],
      writes = [];

    const previous = process.env.ADDON_ROOT,
      root = await fs.mkdtemp(path.join(os.tmpdir(), "addon-browser-"));
    process.env.ADDON_ROOT = root;
    try {
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      const admin = await require("../../models/User").create({
        name: "Metrics browser",
        username: "metric_test",
        email: "metric_test@example.invalid",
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
      const token = (await services.auth.createSession(admin, { get: () => "Metrics browser", ip: "127.0.0.1" })).token,
        cookies = await sessionCookies(base, token);

      const route = "/api/admin/addons/performance";
      const headers = { cookie: cookies.map(c => c.name + "=" + c.value).join("; ") };
      const guest = await fetch(base + route);
      assert.equal(guest.status, 401);
      const ordinary = await require("../../models/User").create({
        name: "Member",
        username: "metrics_member",
        email: "metric_member@example.invalid",
        passwordHash: "unused",
        role: "user",
        settings: { loginAlerts: false }
      });
      const member = await services.auth.createSession(ordinary, { get: () => "Metrics browser", ip: "127.0.0.1" });
      const denied = await fetch(base + route, { headers: { cookie: "auth_token=" + member.token } });
      assert.equal(denied.status, 403);
      const report = async () => {
        const response = await fetch(base + route, { headers });
        assert.equal(response.status, 200);
        assert.match(response.headers.get("cache-control"), /no-store/);
        return (await response.json()).data;
      };
      assert.deepEqual((await report()).items, []);
      const parsed = await require("../../services/addons/package").inspect(await example("process-probe"));
      await require("../../services/addons/replicas").retain(parsed);
      await Addon.create({
        _id: parsed.manifest.id,
        manifest: parsed.manifest,
        digest: parsed.digest,
        enabled: true,
        trust: { source: "official", allowNative: true, contentDigest: parsed.contentDigest }
      });
      await Addon.create({
        _id: "internet-toolbox",
        manifest: await example.manifest("internet-toolbox"),
        digest: "c".repeat(64),
        enabled: false
      });
      const sample = {
        _id: "idle",
        addon: "internet-toolbox",
        owner: "test-owner",
        values: { note: "private fixture" }
      };
      await require("../../models/AddonData").collection.insertOne(sample);
      const share = {
        _id: "public",
        addon: "internet-toolbox",
        owner: "test-owner",
        slug: "test",
        key: "one",
        data: { note: "private fixture" }
      };
      await require("../../models/AddonPublicShare").collection.insertOne(share);
      assert.ok((await report()).items.every(i => i.p95Ms === null && i.calls === 0));
      const invoke = async () => {
        const response = await fetch(base + "/api/addons/process-probe/check", { headers });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).data.process, true);
      };
      const rejected = require("../../services/addons/performance").start(
        await Addon.findById("internet-toolbox").lean(),
        admin
      );
      rejected.rejectCapacity();
      rejected.finish(true);
      await invoke();
      const result = await report();
      const [isolated, idle] = result.items;
      assert.equal(isolated.id, "process-probe");
      assert.deepEqual([isolated.calls, isolated.errors, isolated.measured], [1, 0, 1]);
      assert.ok(isolated.peakRssBytes > 0 && isolated.meanCpuMs > 0);
      assert.equal(isolated.packageBytes, parsed.archive.length);
      assert.equal(idle.packageBytes, null);
      assert.deepEqual([idle.calls, idle.errors, idle.capacityRejected], [0, 0, 1]);
      const bytes = mongoose.mongo.BSON.calculateObjectSize;
      assert.equal(idle.dataBytes, bytes(sample) + bytes(share));
      assert.doesNotMatch(JSON.stringify(result), /private fixture|test-owner|digest/);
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
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 900 });
            await context.setCookie(...cookies, { name: "lang", value: lang, url: base });

            let reads = 0,
              failOnce = false;
            await page.setRequestInterception(true);
            page.on("request", req => {
              if (new URL(req.url()).pathname === route) {
                if (req.method() !== "GET") writes.push(req.method());
                reads++;
                if (failOnce) {
                  failOnce = false;
                  return req.abort();
                }
              }
              return req.continue();
            });
            await page.goto(base + "/admin?tab=addons&lang=" + lang, { waitUntil: "domcontentloaded" });
            const toggle = 'button[aria-controls="addon-performance"]',
              panel = "#addon-performance";
            await page.waitForSelector(toggle, { visible: true });
            assert.equal(reads, 0);
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            await page.click(toggle);
            await page.waitForSelector("[data-addon-metric=process-probe]", { visible: true });
            const view = await page.$eval(panel, p => ({
              label: p.querySelector("h3").textContent,
              content: p.innerText,
              shared: p
                .querySelector("[data-addon-metric=internet-toolbox]")
                .innerText.includes(App.t("addon_performance.shared")),
              rejected: [...p.querySelectorAll("[data-addon-metric=internet-toolbox] dt")].find(
                el => el.textContent === App.t("addon_performance.capacity_rejected")
              )?.nextElementSibling.textContent,
              first: p.querySelector("article").dataset.addonMetric,
              overflow: p.scrollWidth - p.clientWidth
            }));
            assert.equal(view.label, lang === "vi" ? "Hiệu năng addon" : "Addon performance");
            assert.equal(view.first, "process-probe");
            assert.equal(view.shared, true);
            assert.equal(view.rejected, "1");
            assert.ok(view.overflow <= 1, JSON.stringify({ lang, width, theme, overflow: view.overflow }));
            assert.doesNotMatch(view.content, /addon_performance\.|undefined|NaN|private fixture/);
            await page.type(panel + " input", "probe");
            assert.equal(await page.$$eval(panel + " article:not([hidden])", els => els.length), 1);
            if (width === 320) {
              failOnce = true;
              await page.click(panel + " button");
              await page.waitForFunction(() =>
                document.querySelector("#addon-performance").innerText.includes(App.t("addon_performance.unavailable"))
              );
              await page.click(panel + " button");
              await page.waitForSelector("[data-addon-metric=process-probe]", { visible: true });
              assert.equal(await page.$$eval(panel + " article:not([hidden])", els => els.length), 1);
            }
            await page.click(toggle);
            assert.equal(await page.$eval(panel, p => p.hidden), true);
            await context.close();
          }
      await services.config.set("addon_performance_scope", "off", "string", "", false);
      await invoke();
      assert.deepEqual(await report(), { scope: "off", items: [] });
      assert.deepEqual(errors, []);
      assert.deepEqual(writes, []);
    } finally {
      await browser?.close();
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await require("../../services/addons/native").stop();
      await mongoose.disconnect();
      if (previous === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
