"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const root = require("node:fs").mkdtempSync(path.join(os.tmpdir(), "qit-studio-trash-browser-"));
process.env.STORAGE_ROOT = root;
process.env.MEDIA_TRASH_MODE = "off";
process.env.MEDIA_TRASH_DAYS = "90";
process.env.CLUSTER_EXPECTED_NODES = "1";
test.after(() => fs.rm(root, { recursive: true, force: true }));
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const { sessionCookies, httpClient } = require("../helpers/core-client");
const uri = process.env.TRASH_TEST_MONGO_URI || process.env.MONGO_URI || "";
const fixtureURI = "mongodb://127.0.0.1:37186/trash_ci?directConnection=true&replicaSet=qit-ci-pr328-rs";
test(
  "Studio Media Trash real API, preview matrix, cancel, restore, purge and delegated permissions",
  { timeout: 180000 },
  async t => {
    assert.ok(uri === fixtureURI || uri === "mongodb://127.0.0.1:27017/app_ci", "requires designated CI fixture");
    await mongoose.connect(uri, { dbName: "app_ci_studio_trash_browser" });
    if (uri === fixtureURI)
      assert.equal((await mongoose.connection.db.admin().command({ hello: 1 })).setName, "qit-ci-pr328-rs");
    let server, browser;
    const prior = process.env.APP_URL;
    try {
      await mongoose.connection.dropDatabase();
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await require("../../models/Config").create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const make = (name, role, admin = []) =>
        require("../../models/User").create({
          name,
          username: "media_trash_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role,
          permissions: { login: true, admin },
          settings: { loginAlerts: false }
        });
      const owner = await make("owner", "admin"),
        reader = await make("reader", "user", ["layout.read", "trash.read"]),
        denied = await make("denied", "user", ["layout.read"]);
      const session = async user =>
        (await services.auth.createSession(user, { get: () => "media trash fixture", ip: "127.0.0.1" })).token;
      const token = await session(owner),
        client = await httpClient(base, token);
      const storage = require("../../services/storage"),
        s3 = require("../../services/storageS3");
      const name = crypto.randomUUID() + "-fixture.png",
        bytes = Buffer.from("synthetic Studio browser media");
      const target = storage.filePath("site/studio", name),
        url = storage.url("site/studio", name);
      const old = new Date(Date.now() - 2 * 86400000);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, bytes);
      await fs.utimes(target, old, old);
      const version = s3.settings().version,
        hash = crypto.createHash("sha256").update(bytes).digest("hex");
      const observationId = crypto
        .createHash("sha256")
        .update(version + ":" + url + ":" + hash + ":")
        .digest("hex");
      const archive = () => client.request("/api/admin/site-assets/" + encodeURIComponent(name), "DELETE");
      assert.equal((await archive()).status, 409, "archive without observations refused");
      await require("../../models/StorageObservation").create({
        _id: observationId,
        version,
        url,
        hash,
        observations: 2,
        firstSeenAt: old,
        lastSeenAt: new Date()
      });
      let archived = await archive();
      assert.equal(archived.status, 200);
      const first = archived.payload.data;
      const payload = id => path.join(root, ".studio-trash", id, "payload");
      assert.deepEqual(await fs.readFile(payload(first.id)), bytes);
      await assert.rejects(() => fs.stat(target), { code: "ENOENT" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const open = async (who, lang, mode, width) => {
        require("../../middleware/rateLimit").reset();
        const page = await browser.newPage();
        page.on("pageerror", error => errors.push(error.message));
        await page.setViewport({ width, height: 900 });
        await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), mode);
        await page.setCookie(...(await sessionCookies(base, who)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=layout&editor=assets", { waitUntil: "networkidle0" });
        await page.waitForSelector("[data-appearance-studio]");
        return page;
      };
      const show = async page => {
        await page.waitForSelector("[data-media-retention-preview]");
        await page.evaluate(
          () => (document.querySelector("[data-media-retention-preview]").closest("details").open = true)
        );
        await page.waitForFunction(
          name =>
            document.querySelector("[data-media-retention-preview]").closest("details").textContent.includes(name),
          {},
          name
        );
      };
      const preview = async page => {
        await page.locator("[data-media-retention-preview]").click();
        await page.waitForFunction(
          () =>
            document.querySelector("[data-media-retention-result]")?.textContent.includes("90") &&
            document.querySelector("[data-media-retention-result]")?.textContent.includes("off")
        );
      };
      for (const lang of ["vi", "en"])
        for (const mode of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const page = await open(token, lang, mode, width);
            await show(page);
            await preview(page);
            assert.equal(
              await page.$$eval("[data-appearance-studio] details .btn-light-danger", list => list.length),
              0
            );
            assert.deepEqual(await fs.readFile(payload(first.id)), bytes);
            t.diagnostic(lang + "/" + mode + "/" + width + " PASS");
            await page.close();
          }
      const page = await open(token, "vi", "light", 390);
      await show(page);
      const clickRow = async (selector, confirm) => {
        await page.evaluate(confirm => {
          App.confirm = async () => confirm;
          App.ensureRecentAuth = async () => true;
        }, confirm);
        await page.locator("[data-appearance-studio] details " + selector).click();
      };
      await clickRow(".btn-light-primary:not([data-media-retention-preview])", false);
      assert.deepEqual(await fs.readFile(payload(first.id)), bytes);
      await clickRow(".btn-light-primary:not([data-media-retention-preview])", true);
      await page.waitForFunction(
        url => [...document.querySelectorAll("[data-appearance-studio] code")].some(e => e.textContent === url),
        {},
        url
      );
      assert.deepEqual(await fs.readFile(target), bytes);
      assert.deepEqual((await client.request("/api/admin/site-assets/trash")).payload.data, []);
      archived = await archive();
      assert.equal(archived.status, 200);
      const second = archived.payload.data;
      const purgePath = "/api/admin/site-assets/trash/" + second.id + "/purge";
      assert.equal((await client.request(purgePath, "POST", { confirm: "PURGE " + second.id })).status, 409);
      const record = path.join(root, ".studio-trash", second.id, "record.json");
      const saved = JSON.parse(await fs.readFile(record, "utf8"));
      await fs.writeFile(
        record,
        JSON.stringify({ ...saved, deletedAt: new Date(Date.now() - 31 * 86400000).toISOString() })
      );
      await page.reload({ waitUntil: "networkidle0" });
      await show(page);
      await page.waitForSelector("[data-appearance-studio] details .btn-light-danger");
      await clickRow(".btn-light-danger", false);
      assert.deepEqual(await fs.readFile(payload(second.id)), bytes);
      await clickRow(".btn-light-danger", true);
      await page.waitForFunction(() => !document.querySelector("[data-appearance-studio] details .btn-light-danger"));
      assert.deepEqual((await client.request("/api/admin/site-assets/trash")).payload.data, []);
      await assert.rejects(() => fs.stat(payload(second.id)), { code: "ENOENT" });
      await page.close();
      const readerToken = await session(reader),
        readerClient = await httpClient(base, readerToken);
      assert.equal((await readerClient.request("/api/admin/site-assets/trash-retention")).status, 200);
      assert.equal((await readerClient.request(purgePath, "POST", { confirm: "PURGE " + second.id })).status, 403);
      const deniedClient = await httpClient(base, await session(denied));
      assert.equal((await deniedClient.request("/api/admin/site-assets/trash-retention")).status, 403);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      if (prior === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prior;
    }
  }
);
