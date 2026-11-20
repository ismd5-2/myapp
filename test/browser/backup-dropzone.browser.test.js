"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const puppeteer = require("puppeteer-core");
test(
  "background import survives navigation without file selection and coalesces socket refreshes",
  { timeout: 60000 },
  async () => {
    const express = require("express"),
      app = express();
    app.use(express.static(path.resolve(__dirname, "../../public")));
    app.get("/api/admin/assets/js/backup-recovery.js", (req, res) =>
      res.sendFile(path.resolve(__dirname, "../../admin-assets/js/backup-recovery.js"))
    );
    app.get("/", (req, res) =>
      res
        .type("html")
        .send(
          '<main id="host"></main><script src="/plugins/global/plugins.bundle.js"></script><script>window.App={t:k=>k.split(".").pop(),toast:()=>{},ensureRecentAuth:async()=>true,ui:{register:()=>{},remoteTable:()=>({ready:Promise.resolve(),destroy(){}})}};</script><script src="/js/ui-media.js"></script><script src="/api/admin/assets/js/backup-recovery.js"></script>'
        )
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    let browser;
    try {
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage(),
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "networkidle0" });
      await page.evaluate(async () => {
        window.handlers = new Map();
        App.socket = { on: (event, callback) => handlers.set(event, callback), off: event => handlers.delete(event) };
        window.model = {
          calls: [],
          importState: null,
          lists: 0,
          activeLists: 0,
          maximumLists: 0,
          hold: false,
          pending: []
        };
        window.request = async (url, options = {}) => {
          if (options.method) model.calls.push([url, options.method]);
          if (url.endsWith("upload-policy")) return { effectiveMaxBytes: 1024 ** 3 };
          if (url.endsWith("/uploads") && !options.method) {
            model.lists++;
            model.activeLists++;
            model.maximumLists = Math.max(model.maximumLists, model.activeLists);
            if (model.hold) await new Promise(resolve => model.pending.push(resolve));
            model.activeLists--;
            return model.importState
              ? [
                  {
                    id: "a".repeat(32),
                    sha256: model.sha256,
                    import: {
                      state: model.importState,
                      result: model.importState === "imported" ? { id: "inert-backup" } : null
                    }
                  }
                ]
              : [];
          }
          if (url.endsWith("/uploads") && options.method === "POST") {
            model.sha256 = options.body.sha256;
            model.bytes = options.body.bytes;
            return { id: "a".repeat(32), bytes: options.body.bytes, offset: 0 };
          }
          if (options.method === "PUT") {
            if (!model.rateAt) {
              model.rateAt = Date.now();
              throw Object.assign(new Error("quota fixture"), { status: 429, retryAfterMs: 1250 });
            }
            model.offset = atob(options.body.data).length;
            return { offset: model.offset };
          }
          if (url.endsWith("/" + "a".repeat(32)) && !options.method) {
            model.statusAt = Date.now();
            return { id: "a".repeat(32), bytes: model.bytes, sha256: model.sha256, offset: model.offset || 0 };
          }
          if (url.endsWith("/finish")) {
            model.importState = "queued";
            return { id: "a".repeat(32), import: { state: "queued" } };
          }
          throw Error("unexpected request " + url);
        };
        window.mount = async () =>
          renderBackupRecovery(document.querySelector("#host"), {
            request,
            active: () => true,
            canUpload: true,
            reload: async () => {
              throw Error("must not start verification or restore");
            }
          });
        window.cleanup = await mount();
        const input = document.querySelector('input[type="file"]'),
          selected = new DataTransfer();
        selected.items.add(new File(["inert upload fixture"], "backup.tar.gz"));
        input.files = selected.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        document.querySelector("form").requestSubmit();
      });
      await page.waitForFunction(() =>
        document.querySelector("[data-backup-upload-state]").textContent.startsWith("import_queued")
      );
      assert.equal(await page.evaluate(() => sessionStorage.length), 1);
      assert.ok(
        await page.evaluate(() => model.statusAt - model.rateAt >= 1200),
        "the server cooldown is respected before reconciling offsets"
      );
      await page.waitForFunction(() => !document.querySelector('button[type="submit"]').disabled);
      const writes = await page.evaluate(() => model.calls.length);
      await page.evaluate(async () => {
        cleanup();
        document.querySelector("#host").replaceChildren();
        model.hold = true;
        model.lists = 0;
        window.cleanup = await mount();
        for (let i = 0; i < 100; i++) handlers.get("backup:changed")();
      });
      assert.equal(await page.evaluate(() => model.lists), 1);
      assert.equal(await page.evaluate(() => document.querySelector('input[type="file"]').files.length), 0);
      await page.evaluate(() => model.pending.shift()());
      await page.waitForFunction(() => model.lists === 2 && model.pending.length === 1);
      await page.evaluate(() => {
        model.importState = "imported";
        model.pending.shift()();
      });
      await page.waitForFunction(() => sessionStorage.length === 0);
      assert.match(await page.$eval("#host", element => element.textContent), /import_imported.*inert-backup/);
      assert.equal(await page.evaluate(() => model.maximumLists), 1);
      assert.equal(await page.evaluate(() => model.calls.length), writes);
      await page.evaluate(() => cleanup());
      assert.equal(await page.evaluate(() => handlers.size), 0);
      assert.equal(await page.$$eval(".dz-hidden-input", elements => elements.length), 0);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
test(
  "Dropzone 260 MiB upload resumes acknowledged bytes, reconciles lost replies and exposes validation errors",
  { timeout: 180000 },
  async () => {
    const root = path.resolve(__dirname, "../..");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "backup-dropzone-browser-"));
    const file = path.join(dir, "large-backup.tar.gz");
    await fs.writeFile(file, "");
    await fs.truncate(file, 260 * 1024 ** 2 + 17);
    let browser;
    const server = http.createServer(async (req, res) => {
      const names = {
        "/bundle.js": "public/plugins/global/plugins.bundle.js",
        "/media.js": "public/js/ui-media.js",
        "/backup.js": "admin-assets/js/backup-recovery.js",
        "/style.css": "public/css/style.bundle.css",
        "/plugins.css": "public/plugins/global/plugins.bundle.css"
      };
      if (names[req.url]) {
        res.setHeader("Content-Type", req.url.endsWith(".css") ? "text/css" : "application/javascript");
        res.end(await fs.readFile(path.join(root, names[req.url])));
        return;
      }
      res.setHeader("Content-Type", "text/html");
      res.end(
        '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/plugins.css"><link rel="stylesheet" href="/style.css"></head><body><main id="host"></main><script src="/bundle.js"></script><script>window.App={t:k=>k,toast:()=>{},ensureRecentAuth:async()=>true,ui:{register:()=>{},remoteTable:()=>({ready:Promise.resolve(),destroy(){}})}};</script><script src="/media.js"></script><script src="/backup.js"></script></body></html>'
      );
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844 });
      await page.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "networkidle0" });
      await page.evaluate(async () => {
        window.model = {
          offset: 0,
          creates: 0,
          attempts: [],
          failStatus: false,
          paused: false,
          failFinish: true,
          lost: false,
          unavailable: false,
          finished: 0
        };
        const request = async (url, options = {}) => {
          if (url.includes("/recovery?")) return { items: [], nextCursor: null };
          if (url.endsWith("/uploads") && !options.method) return [];
          if (url.endsWith("/upload-policy")) return { effectiveMaxBytes: 2 * 1024 ** 3 };
          if (options.method === "POST" && url.endsWith("/uploads")) {
            model.creates++;
            model.bytes = options.body.bytes;
            model.sha256 = options.body.sha256;
            return { id: "a".repeat(32), bytes: model.bytes, offset: 0 };
          }
          if (options.method === "PUT") {
            model.attempts.push(options.body.offset);
            if (options.body.offset !== model.offset) throw Error("wrong offset");
            const bytes = atob(options.body.data).length;
            if (!model.unavailable && model.offset >= 512 * 1024 * 3) {
              model.unavailable = true;
              throw Object.assign(Error("busy"), { status: 503 });
            }
            model.offset += bytes;
            if (!model.lost) {
              model.lost = true;
              throw new TypeError("lost acknowledgement");
            }
            if (!model.paused && model.offset >= 512 * 1024 * 8) {
              model.paused = true;
              document.querySelector("[data-backup-upload-pause]").click();
            }
            return { offset: model.offset };
          }
          if (url.endsWith("/finish")) {
            model.finished++;
            if (model.failFinish) throw Object.assign(Error("INVALID_PACKAGE_VISIBLE"), { status: 400 });
            return { id: "accepted-backup" };
          }
          if (options.method === "DELETE") throw new TypeError("cleanup offline");
          if (model.failStatus) throw Object.assign(Error("STATUS_FORBIDDEN_VISIBLE"), { status: 403 });
          return { id: "a".repeat(32), bytes: model.bytes, sha256: model.sha256, offset: model.offset };
        };
        window.cleanup = await renderBackupRecovery(document.querySelector("#host"), {
          request,
          active: () => true,
          canUpload: true,
          reload: async () => {}
        });
      });
      assert.equal(await page.$eval("[data-backup-upload]", el => !!el.dropzone), true);
      await (await page.$('input[id^="backup-upload-"]')).uploadFile(file);
      await page.click("form button[type=submit]");
      await page.waitForFunction(() => model.paused && !document.querySelector("form button[type=submit]").disabled, {
        timeout: 90000
      });
      const first = await page.evaluate(() => ({
        offset: model.offset,
        creates: model.creates,
        progress: document.querySelector("[data-backup-upload] progress").value
      }));
      assert.equal(first.offset, 8 * 512 * 1024);
      assert.equal(first.creates, 1);
      assert.equal(first.progress, Math.floor((first.offset / (260 * 1024 ** 2 + 17)) * 100));
      await page.evaluate(() => (model.failStatus = true));
      await page.click("form button[type=submit]");
      await page.waitForFunction(() =>
        document.querySelector("[data-backup-upload-state]").textContent.includes("STATUS_FORBIDDEN_VISIBLE")
      );
      assert.equal(await page.evaluate(() => model.creates), 1);
      assert.equal(await page.evaluate(() => sessionStorage.length), 1);
      await page.evaluate(() => {
        model.failStatus = false;
        model.attempts = [];
      });
      await page.click("form button[type=submit]");
      await page.waitForFunction(
        () => document.querySelector("[data-backup-upload-state]").textContent.includes("INVALID_PACKAGE_VISIBLE"),
        { timeout: 90000 }
      );
      assert.equal(await page.evaluate(() => model.attempts[0]), first.offset);
      assert.equal(await page.evaluate(() => model.offset), 260 * 1024 ** 2 + 17);
      assert.equal(await page.evaluate(() => sessionStorage.length), 1);
      assert.ok(await page.$eval("[data-backup-upload]", el => el.textContent.includes("100%")));
      const writes = await page.evaluate(() => model.attempts.length);
      await page.evaluate(() => (model.failFinish = false));
      await page.click("form button[type=submit]");
      await page.waitForFunction(() =>
        document.querySelector("[data-backup-upload-state]").textContent.includes("accepted-backup")
      );
      assert.equal(await page.evaluate(() => model.attempts.length), writes);
      assert.equal(await page.evaluate(() => sessionStorage.length), 0);
      assert.equal(await page.evaluate(() => model.creates), 1);
      await page.screenshot({ path: "/tmp/backup-dropzone-390.png", fullPage: true });
      await page.evaluate(() => cleanup());
      assert.equal(await page.$$eval(".dz-hidden-input", els => els.length), 0);
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
);
