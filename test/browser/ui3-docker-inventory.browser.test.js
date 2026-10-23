"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const updater = require("../../services/systemUpdates");
const inventory = require("../../services/dockerInventory");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test("UI3 Docker inventory pages host snapshot server-side and watches summary only", { timeout: 120000 }, async t => {
  assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  t.mock.method(updater, "available", async () => true);
  t.mock.method(updater, "run", async command => {
    assert.equal(command, "docker-inventory 0");
    return {
      status: "online",
      host: "ui3-fixture-host",
      collectedAt: "2026-10-23T00:00:00Z",
      offset: 0,
      total: 27,
      nextOffset: null,
      containers: Array.from({ length: 27 }, (_, i) => ({
        containerId: String(i + 1).padStart(24, "0"),
        name: "ui3-container-" + String(i).padStart(2, "0"),
        image: "ui3-image",
        state: i % 2 ? "exited" : "running",
        health: "unknown",
        project: i < 18 ? "ui3-project-a" : "ui3-project-b",
        service: "fixture-worker",
        group: "test",
        uptimeSeconds: 100,
        ports: ""
      }))
    };
  });
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_docker_inventory" });
  await mongoose.connection.dropDatabase();
  const server = createApp().listen(0, "127.0.0.1");
  const previous = process.env.APP_URL;
  let browser;
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://localhost:" + server.address().port;
    process.env.APP_URL = base;
    await Config.init();
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "single_login_session", value: false, type: "boolean" },
      { key: "site_url", value: base, type: "string" },
      { key: "site_language", value: "vi", type: "string" }
    ]);
    await services.config.load();
    services.realtime.init(server);
    const admin = await User.create({
      name: "UI3 Docker Admin",
      username: "ui3_docker_admin",
      email: "ui3-docker-admin@example.invalid",
      passwordHash: "unused",
      role: "admin"
    });
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    const errors = [],
      urls = [];
    page.on("pageerror", err => errors.push(err.message));
    page.on("request", req => {
      if (req.url().includes("/api/admin/core/docker/inventory")) urls.push(req.url());
    });
    await page.setViewport({ width: 390, height: 720 });
    const session = await services.auth.createSession(admin, { get: () => "UI3 browser", ip: "127.0.0.1" });
    await page.setCookie({ name: "auth_token", value: session.token, url: base, httpOnly: true });
    await page.goto(base + "/admin?tab=docker", { waitUntil: "domcontentloaded" });
    const rows = "table[data-ui3-docker-inventory] tbody tr";
    await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 25000 }, rows);
    assert.equal(await page.$eval(rows, row => row.closest("table").dataset.appInfiniteRemote), "1");
    assert.ok(urls.some(url => /inventory\?.*limit=10/.test(url)));
    await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
    for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1300 });
    await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, { timeout: 16000 }, rows);
    assert.ok(urls.some(url => /inventory\?.*cursor=/.test(url)));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);

    await page.$eval("select.form-select", node => {
      node.value = "exited";
      node.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.waitForFunction(
      () => {
        const rows = [...document.querySelectorAll("table[data-ui3-docker-inventory] tbody tr")];
        return rows.length === 10 && rows.every(row => row.textContent.includes(App.t("docker_inventory.exited")));
      },
      { timeout: 15000 }
    );
    assert.ok(urls.some(url => /inventory\?.*state=exited/.test(url)));
    await page.waitForFunction(() => App.socket?.connected, { timeout: 12000 });
    const summary = await page.evaluate(async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const data = await new Promise(resolve => {
          App.socket.emit("system:docker-inventory-watch", "summary", resolve);
        });
        if (data?.error !== "busy") return data;
        await new Promise(resolve => setTimeout(resolve, 1100));
      }
      return { error: "busy" };
    });
    assert.equal(summary.total, 27);
    assert.equal(Object.hasOwn(summary, "containers"), false);
    assert.deepEqual(summary.projects, ["ui3-project-a", "ui3-project-b"]);

    await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
    await page.waitForSelector("[data-admin-users-body]", { timeout: 14000 });
    assert.equal(await page.evaluate(() => App.socket.listeners("system:docker-inventory").length), 0);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser?.close();
    inventory.close();
    services.realtime.close();
    await cluster.stop();
    await cache.stop();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previous;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
});
