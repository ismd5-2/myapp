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
