"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const { sessionCookies } = require("../helpers/core-client");
test(
  "operation inspector survives its actual host mount, follows relations, reconciles reconnect and clears revoked access",
  { timeout: 120000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    const services = require("../../services"),
      Config = require("../../models/Config"),
      User = require("../../models/User"),
      Incident = require("../../models/Incident"),
      Task = require("../../models/SystemTask"),
      Repair = require("../../models/RepairRun");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_inspector_browser" });
    let server, browser;
    const previous = process.env.APP_URL;
    try {
      await mongoose.connection.dropDatabase();
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false }
      ]);
      await services.config.load();
      const user = await User.create({
        username: "nc_inspector_browser",
        name: "Inspector fixture",
        email: "nc-inspector@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const incident = await Incident.create({
        title: "NC browser incident <img src=x onerror=alert(1)>",
        fingerprint: "nc_browser_inspector"
      });
      const task = await Task.create({
        title: "NC browser task",
        kind: "repair",
        metadata: { incidentId: String(incident._id), apiToken: "private-marker-never-return" }
      });
      const repair = await Repair.create({
        tool: "cache_rebuild",
        actor: user._id,
        taskId: String(task._id),
        status: "unknown",
        stage: "verify-stage",
        events: [{ at: new Date(), stage: "verify-stage", message: "NC browser timeline" }],
        expiresAt: new Date(Date.now() + 600000)
      });
      const session = await services.auth.createSession(user, {
        get: () => "inspector browser fixture",
        ip: "127.0.0.1"
      });
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      await verifyChangeTimeline(browser, base, session.token, services);
      const page = await browser.newPage(),
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 390, height: 900 });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      const root = "[data-operation-inspector]",
        route = base + "/admin?tab=core&coreTab=features";
      const open = async () => {
        await page.keyboard.down("Control");
        await page.keyboard.press("k");
        await page.keyboard.up("Control");
        await page.waitForFunction(root => document.querySelector(root)?.hidden === false, {}, root);
      };
      const query = async () => {
        await page.$eval(root + ' input[type="search"]', input => {
          input.value = "NC browser";
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      };
      const choose = prefix =>
        page.evaluate(
          ({ root, prefix }) =>
            [...document.querySelector(root).querySelectorAll("button")]
              .find(button => button.textContent.startsWith(prefix))
              .click(),
          { root, prefix }
        );
      const related = type =>
        page.evaluate(
          type =>
            [...document.querySelector("[data-operation-inspector]").querySelectorAll("button")]
              .find(button => button.textContent === App.t("nc.operations_related_" + type))
              .click(),
          type
        );
      await page.goto(route, { waitUntil: "networkidle0" });
      await page.waitForSelector(root);
      await open();
      await query();
      await page.waitForFunction(
        root =>
          [...document.querySelector(root).querySelectorAll("button")].some(button =>
            button.textContent.startsWith("NC browser incident")
          ),
        {},
        root
      );
      await choose("NC browser incident");
      await page.waitForFunction(
        root => document.querySelector(root + " h3")?.textContent.startsWith("NC browser incident"),
        {},
        root
      );
      assert.equal(await page.$$eval(root + " img", nodes => nodes.length), 0);
      await related("task");
      await page.waitForFunction(
        root => document.querySelector(root + " tbody")?.textContent.includes("NC browser task"),
        {},
        root
      );
      await choose("NC browser task");
      await page.waitForFunction(
        root => document.querySelector(root + " h3")?.textContent === "NC browser task",
        {},
        root
      );
      assert.doesNotMatch(await page.$eval(root, node => node.textContent), /private-marker-never-return/);
      await related("repair");
      await page.waitForFunction(
        root => document.querySelector(root + " tbody")?.textContent.includes("cache_rebuild"),
        {},
        root
      );
      await choose("cache_rebuild");
      await page.waitForFunction(
        root => document.querySelector(root + " ol")?.textContent.includes("NC browser timeline"),
        {},
        root
      );
      assert.equal(
        await page.evaluate(
          root => document.querySelector(root).textContent.includes(App.t("nc.operations_next_verify_outcome")),
          root
        ),
        true
      );
      await Repair.updateOne({ _id: repair._id }, { $set: { stage: "after-reconnect" } });
      await page.evaluate(() => {
        App.socket.disconnect();
        App.socket.connect();
      });
      await page.waitForFunction(
        root => document.querySelector(root).textContent.includes("after-reconnect"),
        {},
        root
      );
      const delay = await page.evaluate(async () => {
        const original = window.fetch;
        window.fetch = (url, options) =>
          String(url).includes("nc-rate-fixture")
            ? Promise.resolve(
                new Response(JSON.stringify({ message: "fixture quota" }), {
                  status: 429,
                  headers: { "content-type": "application/json", "retry-after": "2" }
                })
              )
            : original(url, options);
        try {
          await App.request("/nc-rate-fixture");
          return null;
        } catch (error) {
          return error.retryAfterMs;
        } finally {
          window.fetch = original;
        }
      });
      assert.equal(delay, 2000);
      await page.evaluate(() => {
        window.originalInspectorRequest = App.request;
        window.relatedAborted = false;
        App.request = (url, options = {}) => {
          if (url.includes("/related?type=task"))
            return new Promise((resolve, reject) => {
              window.relatedPending = true;
              options.signal?.addEventListener(
                "abort",
                () => {
                  window.relatedAborted = true;
                  reject(new DOMException("Cancelled", "AbortError"));
                },
                { once: true }
              );
            });
          return originalInspectorRequest(url, options);
        };
      });
      await related("task");
      await page.waitForFunction(() => window.relatedPending === true);
      await page.evaluate(() => App.navigate("/profile"));
      await page.waitForFunction(() => window.relatedAborted === true);
      assert.equal(await page.$(root), null);
      await page.goto(route, { waitUntil: "networkidle0" });
      await page.waitForSelector(root);
      await open();
      await query();
      await page.waitForFunction(
        root =>
          [...document.querySelector(root).querySelectorAll("button")].some(button =>
            button.textContent.startsWith("NC browser incident")
          ),
        {},
        root
      );
      await choose("NC browser incident");
      await page.waitForFunction(
        root => document.querySelector(root + " h3")?.textContent.startsWith("NC browser incident"),
        {},
        root
      );
      await User.updateOne(
        { _id: user._id },
        { $set: { role: "user", "permissions.admin": ["system.read", "features.read"] } }
      );
      const socketId = await page.evaluate(() => App.socket.id);
      services.realtime.io.sockets.sockets.get(socketId).emit("permissions:changed", {});
      await page.waitForFunction(root => document.querySelector(root)?.hidden === true, {}, root);
      assert.equal(await page.$eval(root, node => node.textContent.includes("NC browser incident")), false);
      await open();
      await query();
      await page.waitForFunction(
        root =>
          [...document.querySelector(root).querySelectorAll("button")].some(button =>
            button.textContent.startsWith("NC browser task")
          ),
        {},
        root
      );
      assert.equal(await page.$eval(root, node => node.textContent.includes("NC browser incident")), false);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previous === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previous;
    }
  }
);

async function verifyChangeTimeline(browser, base, token, services) {
  const Log = require("../../models/SystemLog");
  const Audit = require("../../models/AuditLog");
  const Flag = require("../../models/FeatureFlag");
  const Sample = require("../../models/ClusterCapacitySample");
  const now = Date.now(),
    sha = "a".repeat(40),
    requestId = "timeline-test-453";
  await Log.create({
    time: new Date(now),
    nodeId: "east-01",
    nodeLabel: "east",
    level: "error",
    message: "private-marker-never-return",
    requestId,
    statusCode: 503,
    releaseSha: sha
  });
  await Audit.create({
    action: "config.update",
    resource: "config",
    target: "private-marker-never-return",
    requestId,
    changes: [{ field: "enabled", before: false, after: true }]
  });
  await Sample.create({
    instanceId: "one",
    bucket: new Date(now),
    measuredAt: new Date(now),
    summary: {
      label: "east",
      nodeId: "east-01",
      release: { releaseSha: sha },
      capacity: { process: { cpuPct: 30, rssMb: 210 } }
    }
  });
  const api = "/api/admin/operation-inspector/changes";
  assert.equal((await fetch(base + api)).status, 401);
  const receipts = [];
  for (const lang of ["vi", "en"])
    for (const theme of ["light", "dark"])
      for (const width of [320, 390, 1280]) {
        const ctx = await browser.createBrowserContext();
        const errors = [];
        try {
          const page = await ctx.newPage();
          page.on("pageerror", error => errors.push(error.message));
          page.setDefaultTimeout(15000);
          await page.setViewport({ width, height: 900 });
          await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), theme);
          await page.setCookie(...(await sessionCookies(base, token)), { name: "lang", value: lang, url: base });
          const root = "[data-change-timeline]";
          await page.goto(base + "/admin?tab=core&coreTab=incidents&changeTimeline=1", {
            waitUntil: "domcontentloaded"
          });
          const log = '[data-change-source="logs"]';
          await page.waitForSelector(log, { visible: true });
          await page.waitForFunction(() => !document.body.classList.contains("page-loading") && App.socket?.connected);
          const result = await page.$eval(root, panel => ({
            text: panel.innerText,
            title: panel.querySelector("h3").textContent,
            key: App.t("nc.ct_title"),
            theme: document.documentElement.getAttribute("data-bs-theme"),
            wider: document.documentElement.scrollWidth - innerWidth,
            panelWidth: panel.scrollWidth - panel.clientWidth,
            count: panel.querySelectorAll("[data-change-status]").length
          }));
          assert.equal(result.title, lang === "vi" ? "Dòng thời gian thay đổi" : "Change timeline");
          assert.equal(result.key, result.title);
          assert.equal(result.theme, theme);
          assert.ok(
            result.wider <= 1 && result.panelWidth <= 1,
            JSON.stringify([width, theme, lang, result.wider, result.panelWidth])
          );
          assert.doesNotMatch(result.text, /private-marker|nc\.ct_|undefined|\[object Object\]/);
          assert.ok(result.text.includes(sha) && result.text.includes("503") && result.text.includes(requestId));
          assert.equal(result.count, 7);
          assert.ok(await page.$('[data-change-source="config"]'));
          assert.ok(await page.$('[data-change-source="capacity"]'));
          if (width === 320) {
            const done = page.waitForResponse(
              r => r.url().includes(api + "?") && new URL(r.url()).searchParams.get("requestId") === requestId
            );
            await page.click(log + " [data-pin=requestId]");
            const response = await done;
            assert.equal(response.status(), 200);
            assert.ok(response.headers()["cache-control"].includes("no-store"));
            await page.waitForSelector(log);
            await page.click(log + " [data-pin=host]");
            await page.waitForFunction(
              () => document.querySelector("[data-change-timeline] [name=host]").value === "east-01"
            );
            await page.waitForSelector(log);
            await page.keyboard.press("Escape");
            assert.equal(await page.$eval(root, n => n.hidden), true);
            assert.equal(await page.$(log), null);
          }
          if (width === 1280 && lang === "en" && theme === "dark") {
            await page.evaluate(() => {
              const original = App.request;
              App.request = async function (path, ...args) {
                if (path.startsWith("/api/admin/operation-inspector/changes?")) {
                  App.request = original;
                  throw new Error("private-transport-error");
                }
                return original.call(this, path, ...args);
              };
            });
            await page.click("[data-change-minutes='15']");
            await page.waitForSelector(root + " .text-danger");
            assert.doesNotMatch(await page.$eval(root, node => node.textContent), /private-transport-error/);
            await page.click(root + " [aria-live] button");
            await page.waitForSelector(log);
            await page.click("[data-inspect-episode]");
            await page.waitForFunction(() =>
              document.querySelector("[data-operation-inspector] h3")?.textContent.startsWith("NC browser incident")
            );
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-operation-inspector] button")]
                .find(b => b.textContent === App.t("nc.ct_around"))
                .click()
            );
            await page.waitForSelector(log);
            const id = await page.evaluate(() => App.socket.id);
            services.realtime.io.sockets.sockets.get(id).emit("permissions:changed", {});
            await page.waitForFunction(() => document.querySelector("[data-change-timeline]").hidden);
            assert.equal(await page.$(log), null);
            const flag = await Flag.create({ key: "change_timeline", name: "Timeline", enabled: false });
            await page.click("[data-open-changes]");
            await page.waitForFunction(() =>
              document.querySelector("[data-change-timeline]").textContent.includes(App.t("nc.ct_disabled"))
            );
            assert.equal(await page.$(log), null);
            await Flag.deleteOne({ _id: flag._id });
          }
          assert.deepEqual(errors, []);
          receipts.push([lang, theme, width]);
        } finally {
          await ctx.close();
        }
      }
  assert.equal(receipts.length, 12);
  console.log(JSON.stringify({ timelineMatrix: receipts }));
}
