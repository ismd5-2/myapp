"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { execFileSync } = require("node:child_process"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const { sessionCookies, deviceFetch } = require("../helpers/core-client");
test(
  "installed File Manager 1.4.0 to 1.5.0 preserves owner data and upgraded uploads across the responsive matrix",
  { timeout: 240000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "app-nc-installed-upload-")),
      previous = process.env.ADDON_ROOT;
    process.env.ADDON_ROOT = directory;
    const services = require("../../services"),
      manager = require("../../services/addons/manager"),
      native = require("../../services/addons/native"),
      example = require("../../services/addons/example"),
      pkg = require("../../services/addons/package"),
      governance = require("../../services/addons/governance"),
      User = require("../../models/User"),
      Config = require("../../models/Config"),
      Addon = require("../../models/Addon");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_installed_media" });
    let server, browser;
    const previousUrl = process.env.APP_URL;
    try {
      await mongoose.connection.dropDatabase();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" }
      ]);
      await services.config.load();
      const admin = await User.create({
        username: "nc_file_upgrade",
        name: "Upgrade fixture",
        email: "nc-upgrade@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const oldArchive = execFileSync(
        "git",
        ["archive", "--format=zip", "03e219bc1a815be049eed006374db27c5252f35d:examples/addons/file-manager"],
        { cwd: path.resolve(__dirname, "../.."), maxBuffer: 8 * 1024 ** 2 }
      );
      const old = await pkg.inspect(oldArchive);
      assert.equal(old.manifest.version, "1.4.0");
      // Admit only this pinned historical package through the normal checksum-trust path.
      await governance.approve(old, admin._id, { allowNative: true, label: "Pinned baseline upgrade fixture" });
      await manager.install({ archive: oldArchive.toString("base64"), digest: old.digest }, admin._id);
      await manager.enabled("file-manager", true);
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      const auth = await services.auth.createSession(admin, {
        get: () => "installed upgrade fixture",
        ip: "127.0.0.1"
      });
      const original = crypto.randomBytes(65537);
      const response = await deviceFetch(base + "/api/addons/file-manager/files/upload", {
        method: "POST",
        headers: {
          authorization: "Bearer " + auth.token,
          "content-type": "application/octet-stream",
          "x-file-name": "before-upgrade.bin",
          "x-upload-id": crypto.randomUUID()
        },
        body: original
      });
      assert.equal(response.status, 201);
      const saved = (await response.json()).data;
      const archive = await example("file-manager"),
        parsed = await pkg.inspect(archive);
      assert.equal(parsed.manifest.version, "1.5.0");
      assert.equal((await governance.trustStatus(parsed)).source, "official");
      const upgraded = await manager.install({ archive: archive.toString("base64"), digest: parsed.digest }, admin._id);
      assert.equal(upgraded.enabled, true);
      assert.equal(upgraded.history.at(-1).manifest.version, "1.4.0");
      assert.equal(upgraded.trust.contentDigest, parsed.contentDigest);
      const download = await deviceFetch(base + "/api/addons/file-manager/files/" + saved._id + "/download", {
        headers: { authorization: "Bearer " + auth.token }
      });
      assert.equal(download.status, 200);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), original);
      const installedAsset = await fs.readFile(
        path.join(manager.root(), "packages", "file-manager", parsed.digest, "assets/file-manager.js"),
        "utf8"
      );
      assert.match(installedAsset, /App\.media\.upload/);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage(),
              errors = [],
              uploads = [];
            const large = width === 390 && lang === "vi" && theme === "light";
            const offsets = [];
            let fail = true;
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 900 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, auth.token)), { name: "lang", value: lang, url: base });
            await page.setRequestInterception(true);
            page.on("request", request => {
              if (request.method() === "POST" && request.url().endsWith("/files/upload")) {
                const name = decodeURIComponent(
                  request.headers()["x-file-name"] || request.headers()["x-part-name"] || ""
                );
                if (request.headers()["x-part-name"]) {
                  const offset = Number(request.headers()["x-upload-offset"]);
                  offsets.push(offset);
                  if (offset === 0) return request.continue();
                  if (offsets.length === 3)
                    return request.respond({ status: 429, headers: { "Retry-After": "1" }, body: "" });
                }
                uploads.push(name);
                if (name.endsWith("two.txt") && fail) {
                  fail = false;
                  return request.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ status: false, message: "controlled owner upload failure" })
                  });
                }
              }
              return request.continue();
            });
            await page.goto(base + "/addons/file-manager", { waitUntil: "load" });
            const zone = '[data-addon-page="file-manager"] .dropzone';
            await page.waitForFunction(
              selector => {
                const element = document.querySelector(selector);
                return Boolean(element?.dropzone && element.querySelector('input[type="file"]'));
              },
              {},
              zone
            );
            await page.evaluate(
              ({ zone, tag, large }) => {
                const data = new DataTransfer();
                for (const name of ["one.txt", "two.txt", "three.txt"])
                  data.items.add(
                    new File([large && name === "two.txt" ? new Uint8Array(8 * 1024 * 1024 + 23) : name], tag + name, {
                      type: "text/plain"
                    })
                  );
                const input = document.querySelector(zone).querySelector('input[type="file"]');
                input.files = data.files;
                input.dispatchEvent(new Event("change", { bubbles: true }));
              },
              { zone, large, tag: `${lang}-${theme}-${width}-` }
            );
            assert.equal(uploads.length, 0, "selection is inert");
            await page.evaluate(() =>
              [...document.querySelectorAll('[data-addon-page="file-manager"] button')]
                .find(button => button.textContent.trim() === App.t("nc.upload_all"))
                .click()
            );
            await page.waitForFunction(
              zone => document.querySelector(zone).querySelectorAll(".btn-light-danger").length === 1,
              {},
              zone
            );
            assert.equal(uploads.length, 3, "failure does not prevent the next selected file");
            await page.waitForFunction(
              () =>
                [...document.querySelectorAll('[data-addon-page="file-manager"] button')].find(
                  button => button.textContent.trim() === App.t("nc.upload_all")
                )?.disabled === false
            );
            await page.evaluate(() =>
              [...document.querySelectorAll('[data-addon-page="file-manager"] button')]
                .find(button => button.textContent.trim() === App.t("nc.upload_all"))
                .click()
            );
            await page.waitForFunction(
              zone => document.querySelector(zone).querySelectorAll(".btn-light-danger").length === 0,
              {},
              zone
            );
            if (large) assert.deepEqual(offsets, [0, 8388608, 8388608, 8388608]);
            assert.equal(uploads.length, 4, "retry resends only the failed file");
            assert.equal(
              await page.evaluate(async () => {
                await document.fonts.ready;
                return document.documentElement.scrollWidth <= innerWidth + 1;
              }),
              true
            );
            assert.deepEqual(errors, []);
            await context.close();
            console.log(`Installed File Manager ${lang}/${theme}/${width} PASS`);
          }
      assert.equal((await Addon.findById("file-manager")).manifest.version, "1.5.0");
      await assert.rejects(manager.install({ archive: oldArchive.toString("base64"), digest: old.digest }, admin._id), {
        statusCode: 409
      });
    } finally {
      await browser?.close();
      services.realtime.close();
      await native.unload("file-manager").catch(() => {});
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previous === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous;
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
);
