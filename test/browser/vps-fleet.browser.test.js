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
async function verifyMap(page, { lang, theme, width, index, node, Node, services }) {
  const panel = "[data-system-map]";
  const open = "[data-open-system-map]";
  const peer = '[data-map-node="peer"]';
  await Node.updateOne(
    { _id: node._id },
    { $set: { "observed.routing": { checkedAt: new Date(), healthy: true, ready: true } } }
  );
  await page.click(open);
  await page.waitForSelector(peer + '[data-map-state="ready"]', { visible: true, timeout: 8000 });
  const info = await page.$eval(panel, map => ({
    title: map.querySelector("h3").textContent,
    text: map.textContent,
    safe: !map.querySelector("img"),
    fits: map.scrollWidth <= map.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1,
    timestamps: [...map.querySelectorAll("[data-map-node]")].every(n => n.querySelector("time[datetime]")),
    links: [...map.querySelectorAll("a[href]")].map(a => a.getAttribute("href")),
    hasAction: [...map.querySelectorAll("[data-map-node]")].every(n => n.querySelector("a[href],button"))
  }));
  assert.equal(info.title, lang === "vi" ? "Bản đồ hệ thống" : "System map");
  assert.ok(info.fits && info.safe && info.timestamps && info.hasAction, lang + " " + theme + " " + width);
  assert.doesNotMatch(info.text, /vps\.map_|undefined|private-marker|\[object Object\]/);
  for (const tab of ["database", "cache", "cloudflare", "docker"])
    assert.ok(info.links.includes("/admin?tab=core&coreTab=" + tab), tab);
  assert.ok(info.links.includes("/admin?tab=tasks&taskTab=workers"));
  if (
    process.env.VPS_BROWSER_EVIDENCE &&
    lang === "vi" &&
    ((theme === "dark" && width === 390) || (theme === "light" && width === 1280))
  ) {
    const capture = await page.$(panel);
    await capture.screenshot({ path: process.env.VPS_BROWSER_EVIDENCE + "-" + width + ".png" });
  }
  if (index === 0) {
    await Node.updateOne({ _id: node._id }, { $set: { "observed.routing.checkedAt": new Date(Date.now() - 95000) } });
    const refresh = "[data-map-refresh]";
    await page.$eval(panel, el => el.scrollIntoView({ block: "start", behavior: "instant" }));
    await page.waitForFunction(() => {
      const b = document.querySelector("[data-map-refresh]");
      const r = b.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
    });
    await page.click(refresh);
    await page.waitForSelector(peer + '[data-map-state="unknown"]');
    await page.evaluate(() => {
      const original = App.request;
      App.request = function (path, ...args) {
        if (path === "/api/admin/vps/system-map") {
          App.request = original;
          throw new Error("private-marker");
        }
        return original.call(this, path, ...args);
      };
    });
    await page.click(refresh);
    await page.waitForFunction(() =>
      document.querySelector("[data-system-map]").textContent.includes(App.t("vps.map_failed"))
    );
    assert.equal(await page.$(peer), null);
    assert.doesNotMatch(await page.$eval(panel, el => el.textContent), /private-marker/);
    await page.click(refresh);
    await page.waitForSelector(peer);
    await page.evaluate(() => App.socket.disconnect());
    await page.waitForFunction(() => !document.querySelector("[data-map-node]"));
    await page.evaluate(() => App.socket.connect());
    await page.waitForSelector(peer);
    const flag = await require("../../models/FeatureFlag").create({ key: "system_map", name: "Map", enabled: false });
    await page.click(refresh);
    await page.waitForFunction(() =>
      document.querySelector("[data-system-map]").textContent.includes(App.t("vps.map_disabledMap"))
    );
    assert.equal(await page.$(peer), null);
    await flag.deleteOne();
    await page.click(refresh);
    await page.waitForSelector(peer);
    const socketId = await page.evaluate(() => App.socket.id);
    services.realtime.io.sockets.sockets.get(socketId).emit("permissions:changed", {});
    await page.waitForFunction(() => document.querySelector("[data-system-map]").hidden);
    assert.equal(await page.$(peer), null);
  } else {
    await page.$eval(panel, el => el.scrollIntoView({ block: "start", behavior: "instant" }));
    await page.click("[data-map-close]");
    await page.waitForFunction(() => document.querySelector("[data-system-map]").hidden, { timeout: 4000 });
    assert.equal(await page.$(peer), null);
    assert.equal(await page.$eval(open, el => el.getAttribute("aria-expanded")), "false");
  }
}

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
    const map = require("../../services/systemMapSources");
    t.mock.method(map, "docker", async () => ({
      status: "online",
      collectedAt: new Date(),
      containers: [
        { name: "admin-app-" + "a".repeat(80), state: "running", labels: { value: "private-marker" } },
        { name: "db", state: "running", health: "unhealthy" }
      ]
    }));
    t.mock.method(map, "cloudflare", async () => ({ checkedAt: new Date() }));
    t.mock.method(map, "workers", async () => ({
      total: 1,
      items: [
        { kind: "core", id: "fc43c43a", state: "busy", lastSeenAt: new Date(), nodeId: "primary:app", host: "app" }
      ]
    }));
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
        environment: require("../../services/releaseIdentity").current().environment,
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
      const guest = await fetch(base + "/api/admin/vps/system-map", { redirect: "manual" });
      assert.equal(guest.status, 401);
      await guest.body?.cancel();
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
            await verifyMap(page, { lang, theme, width, index, node, Node, services });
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
              systemMap: true,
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
