"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const puppeteer = require("puppeteer-core");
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
        "/backup.js": "public/js/backup-recovery.js",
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
