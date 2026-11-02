"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  fs = require("node:fs/promises"),
  crypto = require("node:crypto");
const createApp = require("../../app"),
  services = require("../../services"),
  fleet = require("../../services/vpsFleet");
const { sessionCookies } = require("../helpers/core-client"),
  { navigateCore } = require("../helpers/admin-navigation");
const uri = process.env.VPS_BROWSER_MONGO_URI;
test(
  "VPS UI keeps inline enrollment, record modals, live progress and cleanup across vi/en themes and responsive layouts",
  { skip: !uri, timeout: 480000 },
  async t => {
    assert.equal(uri, "mongodb://127.0.0.1:27017/vps_lifecycle_browser_test");
    await mongoose.connect(uri);
    t.after(async () => {
      if (mongoose.connection.readyState) await mongoose.disconnect();
    });
    await mongoose.connection.dropDatabase();
    const Node = require("../../models/VpsNode"),
      Operation = require("../../models/VpsOperation"),
      cipher = require("../../services/secretCrypto"),
      policy = require("../../services/vpsPlan");
    await Promise.all([
      Node.init(),
      Operation.init(),
      require("../../models/VpsCluster").init(),
      require("../../models/VpsEvent").init()
    ]);
    const events = [],
      errors = [],
      marker = "vps_browser_" + crypto.randomBytes(4).toString("hex");
    let server, browser, page;
    t.mock.method(services.systemUpdates, "run", async command => {
      if (command === "lb-status")
        return { available: true, configured: false, controllerFresh: false, nodes: [], history: [] };
      throw new Error("unexpected_host_command");
    });
    try {
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      const admin = await require("../../models/User").create({
        name: "VPS Browser",
        username: marker,
        email: marker + "@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const keys = require("ssh2").utils.generateKeyPairSync("ed25519");
      const node = await Node.create({
        enrollmentKey: marker,
        label: "<img src=x> fixture VPS",
        address: "192.0.2.21",
        port: 22,
        username: "root",
        fingerprint: "SHA256:" + "a".repeat(43),
        publicKey: keys.public,
        connectionEncrypted: cipher.encrypt(JSON.stringify({ managed: { privateKey: keys.private } })),
        state: "active",
        observed: { release: { sha: "a".repeat(40) } }
      });
      const operation = await Operation.create({
        node: node._id,
        actor: admin._id,
        requestKey: marker,
        action: "inspect",
        state: "running",
        progress: 20,
        currentStep: "inventory",
        startedAt: new Date(),
        steps: policy.plan("inspect")
      });
      await fleet.cluster();
      await require("../../models/VpsCluster").updateOne(
        { _id: "fleet" },
        {
          $set: {
            state: "active",
            autoUpdate: false,
            lastWorkerAt: new Date(),
            desiredRelease: { sha: "a".repeat(40) }
          }
        }
      );
      for (let i = 0; i < 15; i++)
        await fleet.append(operation._id, "inventory", "installing", { message: "initial_" + i });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await services.config.set("site_url", base, "string", "", true);
      services.realtime.init(server);
      const token = (await services.auth.createSession(admin, { get: () => "VPS browser", ip: "127.0.0.1" })).token,
        cookies = await sessionCookies(base, token);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
      });
      let index = 0;
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext();
            page = await context.newPage();
            await page.setViewport({ width, height: 900 });
            await context.setCookie(...cookies, { name: "lang", value: lang, url: base });
            page.on("pageerror", e => errors.push({ lang, theme, width, message: e.message }));
            const reads = { nodes: 0, operations: 0 };
            page.on("request", req => {
              const p = new URL(req.url()).pathname;
              if (p === "/api/admin/vps/nodes") reads.nodes++;
              if (p === "/api/admin/vps/operations") reads.operations++;
            });
            await page.goto(base + "/admin?tab=core&coreTab=loadbalancer&lang=" + lang, {
              waitUntil: "domcontentloaded"
            });
            await page.waitForSelector("[data-vps-manager]");
            await page.waitForSelector("[data-vps-node]");
            await page.waitForFunction(() => App.socket?.connected && !document.querySelector(".page-loader.show"));
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            assert.equal(await page.evaluate(() => App.t("vps.title").startsWith("vps.")), false);
            assert.equal(await page.$("[data-vps-node] img"), null);
            const details = await page.$("[data-vps-field=label]");
            await details.evaluate(input => {
              input.closest("details").open = true;
              input.value = "Unsaved fixture";
              input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            assert.equal(await page.$eval("[data-vps-field=label]", el => Boolean(el.closest(".modal"))), false);
            await page.evaluate(() => {
              const row = document.querySelector("[data-vps-operation]");
              [...row.querySelectorAll("button")].find(b => b.textContent === App.t("vps.detail")).click();
            });
            await page.waitForSelector("[data-vps-live-log]");
            const message = "fixture_sequence_" + ++index;
            await fleet.append(operation._id, "inventory", "installing", { message });
            await page.waitForFunction(
              message => document.querySelector("[data-vps-live-log]")?.textContent.includes(message),
              {},
              message
            );
            assert.equal(await page.$eval("[data-vps-field=label]", el => el.value), "Unsaved fixture");
            await page.evaluate(() => {
              const row = document.querySelector("[data-vps-node]");
              [...row.querySelectorAll(".dropdown-item")].find(b => b.textContent === App.t("vps.edit")).click();
            });
            await page.waitForSelector(".app-editor-modal.show", { visible: true });
            assert.equal(
              await page.$eval(".app-editor-modal.show [data-vps-field=address]", el => el.value),
              "192.0.2.21"
            );
            await page.evaluate(() =>
              document
                .querySelector(".app-editor-modal.show > .modal-dialog > .modal-content > .modal-header > button")
                .click()
            );
            await page.waitForSelector(".app-editor-modal.show", { hidden: true });
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
              true,
              "viewport " + width + " " + lang + " " + theme
            );
            assert.equal(reads.nodes, 1, "one registry owner");
            assert.equal(reads.operations, 1, "one operation history owner");
            await page.evaluate(() => {
              const field = document.querySelector("[data-vps-field=label]");
              field.value = "";
              field.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await navigateCore(page, "database");
            await page.waitForFunction(() => !document.querySelector("[data-vps-manager]"));
            assert.equal(await page.$(".app-editor-modal.show"), null);
            events.push({
              lang,
              theme,
              width,
              liveLog: true,
              formPreserved: true,
              tableModal: true,
              singleRegistryRequest: true
            });
            await context.close();
            page = null;
          }
      assert.deepEqual(errors, []);
      if (process.env.VPS_BROWSER_EVIDENCE)
        await fs.writeFile(
          process.env.VPS_BROWSER_EVIDENCE,
          JSON.stringify({ matrix: events, errors, at: new Date().toISOString() }, null, 2)
        );
    } catch (error) {
      if (page && process.env.VPS_BROWSER_SCREENSHOT)
        await page.screenshot({ path: process.env.VPS_BROWSER_SCREENSHOT, fullPage: true }).catch(() => {});
      throw error;
    } finally {
      await browser?.close();
      services.loadBalancer.close();
      services.realtime.close();
      server?.closeAllConnections();
      if (server) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
