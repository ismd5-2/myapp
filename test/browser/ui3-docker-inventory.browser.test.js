"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Operation = require("../../models/DockerOperation");
const Build = require("../../models/DockerBuildJob");
const services = require("../../services");
const updater = require("../../services/systemUpdates");
const inventory = require("../../services/dockerInventory");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 Docker inventory/history matrix: cursor, filters, retry, realtime, ACL and teardown",
  { timeout: 240000 },
  async t => {
    const uri = process.env.UI3_DOCKER_MONGO_URI || process.env.MONGO_URI || "";
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:(?:27017|37069)\/app_ci$/);
    let changed = false;
    t.mock.method(updater, "available", async () => true);
    t.mock.method(updater, "run", async command => {
      assert.equal(command, "docker-inventory 0");
      return {
        status: "online",
        host: "ui3-fixture-host",
        collectedAt: "2026-10-25T00:00:00Z",
        offset: 0,
        total: 27,
        nextOffset: null,
        containers: Array.from({ length: 27 }, (_, i) => ({
          containerId: String(i + 1).padStart(24, "0"),
          name: "ui3-container-" + String(i).padStart(2, "0"),
          image: "ui3-image",
          state: i % 2 ? "exited" : "running",
          health: changed && [0, 2, 4].includes(i) ? "unhealthy" : "unknown",
          project: i < 18 ? "ui3-project-a" : "ui3-project-b",
          service: "fixture-worker",
          group: "test",
          uptimeSeconds: 100,
          ports: ""
        }))
      };
    });
    await mongoose.connect(uri, { dbName: "app_ci_ui3_docker_inventory" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previous = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      await require("../../models/Config").create({
        key: "table_presentation",
        type: "object",
        value: {
          tables: {
            "admin.docker-inventory": { mode: "scroll", batchSize: 10 },
            "admin.docker-operations": { mode: "scroll", batchSize: 10 },
            "admin.docker-builds": { mode: "scroll", batchSize: 10 }
          }
        }
      });
      services.realtime.init(server);
      const makeUser = (name, role, permissions = {}) =>
        User.create({
          name,
          username: name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role,
          permissions,
          settings: { loginAlerts: false }
        });
      const admin = await makeUser("ui3_docker_admin", "admin");
      const reader = await makeUser("ui3_docker_reader", "user", { admin: ["docker.read", "system.read"] });
      const outsider = await makeUser("ui3_docker_outsider", "user");
      const jobs = Array.from({ length: 27 }, (_, i) => ({
        owner: admin._id,
        releaseSha: "a".repeat(40),
        preview: { host: "fixture", name: "history-" + i, project: "ui3", service: "worker" },
        expiresAt: new Date(Date.now() + 300000),
        status: "succeeded"
      }));
      await Operation.insertMany(jobs.map(job => ({ ...job, action: "restart" })));
      await Build.insertMany(jobs.map(job => ({ ...job, mode: "build" })));
      await Operation.create({ ...jobs[0], owner: outsider._id, action: "stop", preview: { name: "FOREIGN_OWNER" } });
      await Build.create({ ...jobs[0], owner: outsider._id, mode: "update", preview: { service: "FOREIGN_OWNER" } });
      const session = await services.auth.createSession(admin, { get: () => "UI3 Docker", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const rows = "table[data-ui3-docker-inventory] tbody tr";
      const history = kind => 'table[data-ui3-docker-history="' + kind + '"] tbody tr';
      const errors = [];
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            changed = false;
            await inventory.snapshot(true);
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext();
            const page = await context.newPage(),
              urls = [];
            page.on("pageerror", err => errors.push(err.message));
            page.on("request", req => {
              if (req.url().includes("/core/docker/")) urls.push(req.url());
            });
            await page.setViewport({ width, height: 844 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            const retry = lang === "en" && theme === "dark" && width === 320;
            if (retry) {
              const failed = new Set();
              await page.setRequestInterception(true);
              page.on("request", req => {
                const url = new URL(req.url());
                if (/\/(inventory|operations|build\/jobs)$/.test(url.pathname) && !failed.has(url.pathname)) {
                  failed.add(url.pathname);
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture retry" })
                  });
                } else void req.continue();
              });
            }
            await page.goto(base + "/admin?tab=docker", { waitUntil: "networkidle0" });
            if (retry) {
              for (const table of [
                "[data-ui3-docker-inventory]",
                '[data-ui3-docker-history="operations"]',
                '[data-ui3-docker-history="build"]'
              ]) {
                // Shared status is a sibling of the responsive wrapper.
                await page.evaluate(table => {
                  const node = document.querySelector(table);
                  node.closest(".card-body").querySelector("[data-app-infinite-status] button:not(.d-none)").click();
                }, table);
              }
            }
            await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 20000 }, rows);
            if (!retry)
              assert.equal(urls.filter(url => url.includes("/inventory?")).length, 1, "one initial inventory request");
            assert.equal(await page.$eval(rows, row => row.closest("table").dataset.appInfiniteRemote), "1");
            for (const selector of [rows, history("operations"), history("build")]) {
              await page.waitForFunction(sel => document.querySelectorAll(sel).length >= 10, {}, selector);
              await page.$eval(selector + ":last-child", node => node.scrollIntoView({ block: "end" }));
              for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1400 });
              await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, {}, selector);
            }
            for (const endpoint of ["/inventory?", "/operations?", "/build/jobs?"])
              assert.ok(
                urls.some(url => url.includes(endpoint) && url.includes("cursor=")),
                endpoint + " server cursor"
              );
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + theme + width
            );
            assert.equal(await page.evaluate(() => document.body.textContent.includes("FOREIGN_OWNER")), false);
            await page.evaluate(sel => {
              window.beforeDocker = Array.from(document.querySelectorAll(sel));
              const viewport = window.beforeDocker[0].closest(".table-responsive");
              viewport.scrollTop = 90;
              window.oldDockerScroll = viewport.scrollTop;
            }, rows);
            changed = true;
            const updated = inventory.summarize(await inventory.snapshot(true));
            services.realtime.io.emit("system:docker-inventory", updated);
            await page.waitForFunction(
              () => document.querySelectorAll("[data-docker-container] .badge-light-danger").length === 3
            );
            assert.equal(
              await page.evaluate(sel => {
                const current = Array.from(document.querySelectorAll(sel));
                return (
                  current.length === window.beforeDocker.length &&
                  current.every((row, i) => (row !== window.beforeDocker[i]) === [0, 2, 4].includes(i)) &&
                  current[0].closest(".table-responsive").scrollTop === window.oldDockerScroll
                );
              }, rows),
              true
            );
            await page.click('[data-docker-filter="attention"]');
            await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, {}, rows);
            assert.equal(await page.$eval('[data-docker-filter="attention"] span', node => node.textContent), "16");
            if (width === 320 || width === 1280)
              await page.screenshot({ path: "/tmp/ui3-docker29-" + lang + "-" + theme + "-" + width + ".png" });
            await page.evaluate(() => {
              const select = document.querySelectorAll("section.card select")[0];
              select.value = "exited";
              select.dispatchEvent(new Event("change", { bubbles: true }));
            });
            await page.waitForFunction(
              sel => {
                const nodes = [...document.querySelectorAll(sel)];
                return (
                  nodes.length === 10 &&
                  nodes.every(node => node.textContent.includes(App.t("docker_inventory.exited")))
                );
              },
              {},
              rows
            );
            await page.evaluate(() => {
              const select = document.querySelectorAll("section.card select")[1];
              select.value = "ui3-project-b";
              select.dispatchEvent(new Event("change", { bubbles: true }));
            });
            await page.waitForFunction(sel => document.querySelectorAll(sel).length === 4, {}, rows);
            await page.evaluate(() => {
              const input = document
                .querySelector("[data-ui3-docker-inventory]")
                .closest("section")
                .querySelector('input[type="search"]');
              input.value = "ui3-container-19";
              input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await page.waitForFunction(
              sel =>
                document.querySelectorAll(sel).length === 1 &&
                document.querySelector(sel).textContent.includes("ui3-container-19"),
              {},
              rows
            );
            assert.ok(
              urls.some(
                url =>
                  url.includes("q=ui3-container-19") &&
                  url.includes("project=ui3-project-b") &&
                  url.includes("state=exited")
              )
            );
            await page.waitForFunction(() => App.socket?.connected);
            const summary = await page.evaluate(async () => {
              await new Promise(resolve => setTimeout(resolve, 1100));
              return new Promise(resolve => App.socket.emit("system:docker-inventory-watch", "summary", resolve));
            });
            assert.equal(summary.total, 27);
            assert.equal(Object.hasOwn(summary, "containers"), false);
            assert.deepEqual(summary.projects, ["ui3-project-a", "ui3-project-b"]);
            // Deliver real Socket.IO invalidations; HTTP remains scoped by current filters/owner.
            const count = urls.length;
            services.realtime.io.emit("system:docker-inventory", summary);
            services.realtime.io.emit("system:docker-operation", {});
            services.realtime.io.emit("system:docker-build-changed", {});
            await page.waitForResponse(res => res.url().includes("/inventory?") && res.status() === 200);
            await page.waitForFunction(
              sel =>
                document.querySelectorAll(sel).length === 1 &&
                document.querySelector(sel).textContent.includes("ui3-container-19"),
              {},
              rows
            );
            assert.ok(urls.length > count);
            if (retry) {
              await page.evaluate(() => {
                const emit = App.socket.emit;
                App.socket.emit = function (event, ...args) {
                  if (event === "system:docker-inventory-watch") {
                    args.at(-1)?.({ error: "busy" });
                    return this;
                  }
                  return emit.call(this, event, ...args);
                };
                App.socket.listeners("connect").forEach(fn => fn());
                App.socket.emit = emit;
              });
              assert.equal(
                await page.$eval("[data-ui3-docker-inventory]", table =>
                  table
                    .closest("section")
                    .previousElementSibling.previousElementSibling.textContent.includes(
                      App.t("docker_inventory.offline")
                    )
                ),
                false
              );
              await page.evaluate(() => {
                const original = App.request;
                window.ui3Pending = [];
                App.request = (url, options) => {
                  if (/\/core\/docker\/(inventory|operations|build\/jobs)\?/.test(url)) {
                    return new Promise(resolve => window.ui3Pending.push({ signal: options.signal, resolve }));
                  }
                  return original(url, options);
                };
                App.socket
                  .listeners("system:docker-inventory")
                  .forEach(fn => fn({ status: "online", total: 27, projects: [] }));
                App.socket.listeners("system:docker-operation").forEach(fn => fn({}));
                App.socket.listeners("system:docker-build-changed").forEach(fn => fn({}));
              });
              await page.waitForFunction(() => window.ui3Pending.length === 3);
            }
            await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
            await page.waitForSelector("[data-admin-users-body]");
            for (const event of ["system:docker-inventory", "system:docker-operation", "system:docker-build-changed"])
              assert.equal(await page.evaluate(event => App.socket.listeners(event).length, event), 0);
            if (retry) {
              assert.equal(await page.evaluate(() => ui3Pending.every(p => p.signal.aborted)), true);
              await page.evaluate(() =>
                ui3Pending.forEach(p =>
                  p.resolve({ data: { status: "online", items: [{ name: "LATE_DOCKER" }], nextCursor: null } })
                )
              );
              assert.equal(await page.evaluate(() => document.body.textContent.includes("LATE_DOCKER")), false);
            }
            await context.close();
            console.log("Docker matrix PASS", lang, theme, width);
          }
      for (const user of [reader, outsider]) {
        const page = await browser.newPage();
        const auth = await services.auth.createSession(user, { get: () => "UI3 reader", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, auth.token)));
        await page.goto(base + "/admin?tab=docker", { waitUntil: "networkidle0" });
        if (user === reader) await page.waitForSelector(rows);
        assert.equal(await page.$$eval("[data-ui3-docker-history]", nodes => nodes.length), 0);
        const statuses = await page.evaluate(async () =>
          Promise.all(
            ["inventory?limit=10", "operations?limit=10", "build/jobs?limit=10"].map(
              async path => (await fetch("/api/admin/core/docker/" + path)).status
            )
          )
        );
        assert.deepEqual(statuses, user === reader ? [200, 403, 403] : [403, 403, 403]);
        await page.close();
      }
      assert.deepEqual(errors, []);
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
  }
);
