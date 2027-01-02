"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const express = require("express");
const { Server } = require("socket.io");
const puppeteer = require("puppeteer-core");
const update = require("../../services/productionUpdate");

test(
  "production switch preserves user drafts through socket loss and lets admins keep monitoring",
  { timeout: 60000 },
  async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "production-browser-"));
    const marker = path.join(directory, ".managed-production-update");
    const before = globalThis.configs;
    globalThis.configs = { setup_completed: true, analytics_enabled: false, site_url: "" };
    const app = express();
    app.use(express.static(path.resolve(__dirname, "../../public")));
    app.use(require("../../middleware/i18n"));
    app.use(require("../../middleware/response"));
    let statusReads = 0;
    app.get("/api/system/native-status", (_req, res) => {
      statusReads++;
      res.apiSuccess({ maintenance: update.active(), productionUpdate: update.active() });
    });
    app.use((req, _res, next) => {
      if (req.get("X-Test-Role") === "admin") req.user = { role: "admin" };
      next();
    });
    app.use(require("../../middleware/maintenance"));
    app.use("/api/system", require("../../routers/system"));
    app.get("/standalone", async (req, res) => {
      const html = '<!doctype html><html lang="vi"><head></head><body><textarea id="draft"></textarea></body></html>';
      res.send(await require("../../services/standaloneCookieUi").decorate(html, { lang: req.lang }));
    });
    let reads = 0;
    app.get("/read", (_req, res) => res.json({ reads: ++reads }));
    app.get("/draft", (req, res) => {
      const title = req.t("frontend.production_update_title");
      const message = req.t("frontend.production_update_message");
      res.send(`<!doctype html><html lang="${req.lang}" data-bs-theme-mode="${req.lang === "en" ? "dark" : "light"}">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/css/style.bundle.css"><link rel="stylesheet" href="/css/ui-feedback.css">
      <body data-app-full-admin="${req.user?.role === "admin"}"><textarea id="draft"></textarea><button id="save">Save</button>
      <script>
        window.config={analytics:{enabled:false}};
        const labels=${JSON.stringify({ "frontend.production_update_title": title, "frontend.production_update_message": message })};
        window.App={t:key=>labels[key]||key};
        window.saves=0;
        document.querySelector("#save").onclick=()=>window.saves++;
      </script>
      <script src="/socket.io/socket.io.js"></script><script src="/js/ui-feedback.js"></script><script src="/js/scripts.js"></script>
      </body></html>`);
    });
    const server = app.listen(0, "127.0.0.1");
    const io = new Server(server);
    let browser;
    t.after(async () => {
      update.stop();
      await browser?.close();
      io.close();
      server.closeAllConnections();
      fs.rmSync(directory, { force: true, recursive: true });
      globalThis.configs = before;
    });
    io.on("connection", socket => {
      if (!socket.handshake.auth.updateOnly) socket.data.role = socket.handshake.headers["x-test-role"] || "user";
      update.connected(socket);
    });
    await update.start(io, directory);
    browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH || process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const base = "http://127.0.0.1:" + server.address().port;
    const pages = [];
    const errors = [];
    const dialog = "dialog.app-production-update[open]";
    for (const [lang, width] of [
      ["vi", 320],
      ["vi", 390],
      ["en", 1280]
    ]) {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width, height: 760 });
      await page.setExtraHTTPHeaders({ "accept-language": lang });
      await page.goto(base + "/draft");
      assert.deepEqual(errors, []);
      await page.waitForFunction(() => window.App?.socket?.connected);
      await page.type("#draft", "draft 123");
      await page.evaluate(() => {
        window.originalDraft = document.querySelector("#draft");
        window.originalDraft.setSelectionRange(1, 5);
        window.firstSocket = App.socket.id;
      });
      pages.push(page);
    }
    const admin = await browser.newPage();
    admin.setDefaultTimeout(8000);
    admin.on("pageerror", error => errors.push(error.message));
    await admin.setViewport({ width: 390, height: 760 });
    await admin.setExtraHTTPHeaders({ "x-test-role": "admin", "accept-language": "vi" });
    await admin.goto(base + "/draft");
    await admin.waitForFunction(() => App.socket?.connected);
    const adminSocket = await admin.evaluate(() => App.socket.id);
    assert.equal(io.sockets.sockets.get(adminSocket).data.role, "admin");
    const standalone = await browser.newPage();
    standalone.setDefaultTimeout(8000);
    standalone.on("pageerror", error => errors.push(error.message));
    await standalone.setExtraHTTPHeaders({ "accept-language": "vi" });
    await standalone.goto(base + "/standalone");
    await t.waitFor(() => assert.ok([...io.sockets.sockets.values()].some(s => s.handshake.auth.updateOnly)));
    const run = { sha: "a".repeat(40), runId: 21, attempt: 1 };
    update.signal(run, true);
    assert.equal(fs.existsSync(marker), false);
    await standalone.waitForSelector(dialog);
    assert.match(await standalone.$eval(dialog, el => el.textContent), /đang cập nhật/);
    for (const page of pages) {
      await page.bringToFront();
      await page.waitForSelector(dialog);
      assert.match(await page.$eval(dialog, el => el.textContent), /đang cập nhật|System update in progress/);
      await page.keyboard.press("Escape");
      await page.mouse.click(4, 4);
      await page.click("#save");
      assert.equal(await page.evaluate(() => window.saves), 0);
      assert.equal(await page.$$eval(dialog, els => els.length), 1);
      assert.equal(
        await page.$eval(
          dialog,
          el => el.matches(":modal") && el.scrollWidth <= el.clientWidth && el.offsetWidth <= innerWidth
        ),
        true
      );
      if (process.env.UPDATE_SCREENSHOTS)
        await page.screenshot({ path: path.join(process.env.UPDATE_SCREENSHOTS, page.viewport().width + ".png") });
    }
    assert.equal(statusReads, 0, "connected tabs receive updates entirely via Socket.IO");
    await admin.bringToFront();
    assert.equal(await admin.$(dialog), null);
    await admin.click("#save");
    assert.equal(await admin.evaluate(() => window.saves), 1);
    assert.deepEqual(await admin.evaluate(() => App.request("/read")), { reads: 1 });
    const reload = pages.pop();
    const response = await reload.reload({ waitUntil: "domcontentloaded" });
    assert.equal(response.status(), 503);
    await reload.bringToFront();
    await reload.waitForSelector("[data-maintenance-retry]");
    await reload.close();

    // The replacement instance reads the marker before serving the reconnect.
    fs.writeFileSync(marker, "");
    update.stop();
    await update.start(io, directory);
    for (const socket of io.sockets.sockets.values()) socket.conn.close();
    await admin.bringToFront();
    await admin.waitForFunction(id => App.socket.connected && App.socket.id !== id, {}, adminSocket);
    assert.equal(await admin.$(dialog), null);
    assert.deepEqual(await admin.evaluate(() => App.request("/read")), { reads: 2 });
    for (const page of pages) {
      await page.bringToFront();
      await page.waitForFunction(() => App.socket.connected && App.socket.id !== window.firstSocket);
      assert.equal(await page.$$eval(dialog, els => els.length), 1);
    }
    await pages[0].evaluate(() => {
      window.backgroundRead = App.request("/read");
    });
    assert.equal(reads, 2, "the user tab defers its read during the switch");
    // Simulate a controller killed during the switch. The stale file survives.
    const stale = new Date(Date.now() - 120000);
    fs.utimesSync(marker, stale, stale);
    for (const page of pages) {
      await page.bringToFront();
      await page.waitForSelector(dialog, { hidden: true });
      assert.deepEqual(
        await page.evaluate(() => [
          window.originalDraft === document.activeElement,
          window.originalDraft.value,
          window.originalDraft.selectionStart,
          window.originalDraft.selectionEnd
        ]),
        [true, "draft 123", 1, 5]
      );
      await page.keyboard.type("x");
      assert.equal(await page.$eval("#draft", el => el.value), "dx 123");
      await page.click("#save");
      assert.equal(await page.evaluate(() => window.saves), 1);
    }
    await standalone.bringToFront();
    await standalone.waitForSelector(dialog, { hidden: true });
    await pages[1].bringToFront();
    assert.deepEqual(await pages[0].evaluate(() => window.backgroundRead), { reads: 3 });
    // A delayed gateway response must not leave the connected tab locked.
    const beforeRetry = statusReads;
    const locked = await pages[1].evaluate(() => {
      App.productionUpdate.observeResponse(
        new Response(null, { status: 503, headers: { "X-Production-Update": "1" } })
      );
      return App.productionUpdate.active();
    });
    assert.equal(locked, true);
    await pages[1].waitForSelector(dialog, { hidden: true });
    assert.equal(statusReads, beforeRetry);
    // A tab missing both events must catch up on resume without a reload.
    await pages[1].evaluate(() => App.socket.disconnect());
    const retry = { ...run, attempt: 2 };
    update.signal(retry, true);
    await pages[1].evaluate(() => window.dispatchEvent(new Event("online")));
    await pages[1].waitForSelector(dialog);
    update.signal(retry, false);
    await pages[1].evaluate(() => window.dispatchEvent(new Event("online")));
    await pages[1].waitForSelector(dialog, { hidden: true });
    assert.ok(statusReads >= beforeRetry + 2);
    assert.equal(await pages[1].$eval("#draft", el => el.value), "dx 123");
    assert.deepEqual(errors, []);
  }
);
