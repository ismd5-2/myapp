"use strict";
const { sessionCookies, deviceFetch } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  { EJSON, ObjectId } = require("bson");
const uri = process.env.ADMIN_EDITORS_MONGO_URI || process.env.MONGO_URI || "";
test(
  "Admin large editors, protected documents and inline Code Editor retain role and transaction boundaries",
  { skip: !uri && "requires isolated replica Mongo", timeout: 300000 },
  async () => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:(?:37449|27017)\/app_ci(?:\?directConnection=true)?$/);
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "admin-editors-"));
    process.env.CODE_EDITOR_ROOT = directory;
    await mongoose.connect(uri, { dbName: "app_ci_admin_editors", directConnection: true });
    await mongoose.connection.dropDatabase();
    const services = require("../../services"),
      User = require("../../models/User"),
      Config = require("../../models/Config"),
      Audit = require("../../models/AuditLog"),
      Revision = require("../../models/DatabaseDocumentRevision");
    let server, browser;
    try {
      await Promise.all([Audit.init(), Revision.init()]);
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "single_login_session", type: "boolean", value: false },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "site_url", type: "string", value: base }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const accounts = await User.create(
        ["admin", "user"].map(role => ({
          name: "Editor " + role,
          username: "editor_" + role,
          email: role + "@example.invalid",
          role,
          passwordHash: "unused",
          settings: { loginAlerts: false },
          permissions: {
            admin: role === "user" ? ["database.read", "database.documents.read", "database.write", "layout.code"] : []
          }
        }))
      );
      const tokens = [];
      for (const actor of accounts)
        tokens.push(
          (await services.auth.createSession(actor, { get: () => "editor policy fixture", ip: "127.0.0.1" })).token
        );
      const call = async (url, { role = 0, method = "GET", body } = {}) => {
        const response = await deviceFetch(base + url, {
          method,
          headers: {
            authorization: "Bearer " + tokens[role],
            ...(body === undefined ? {} : { "content-type": "application/json" })
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return { status: response.status, body: await response.json() };
      };
      const col = mongoose.connection.db.collection("wallettransactions"),
        id = new ObjectId(),
        text = "a".repeat(160000);
      await col.insertOne({
        _id: id,
        reason: text,
        type: "credit",
        currency: "VND",
        amount: 10,
        token: "hidden-fixture"
      });
      const scope = { database: "app_ci_admin_editors", collection: "wallettransactions", id: EJSON.stringify(id) },
        api = "/api/admin/core/database-explorer/";
      const get = () => call(api + "document?" + new URLSearchParams(scope));
      let original = await get();
      assert.equal(original.status, 200);
      assert.equal(original.body.data.editable, true);
      assert.equal(original.body.data.document.reason, text);
      assert.equal(original.body.data.document.token, "[REDACTED]");
      const delegated = await call(api + "document?" + new URLSearchParams(scope), { role: 1 });
      assert.equal(delegated.body.data.editable, false);
      assert.equal(delegated.body.data.readOnlyReason, "protected");
      const changed = "b".repeat(220000);
      const saved = await call(api + "document/update", {
        method: "POST",
        body: { ...scope, revision: original.body.data.revision, set: { reason: changed } }
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.equal((await col.findOne({ _id: id })).reason, changed);
      assert(await Revision.exists({ _id: saved.body.data.backupId }));
      assert(await Audit.exists({ action: "database.document_update" }));
      assert.equal(
        (
          await call(api + "document/update", {
            method: "POST",
            body: { ...scope, revision: original.body.data.revision, set: { amount: 99 } }
          })
        ).status,
        409
      );
      assert.equal(
        (
          await call(api + "document/update", {
            role: 1,
            method: "POST",
            body: { ...scope, revision: saved.body.data.revision, set: { amount: 99 } }
          })
        ).status,
        403
      );
      assert.equal(
        (
          await call(api + "document/restore", {
            method: "POST",
            body: { ...scope, revision: saved.body.data.revision, backupId: saved.body.data.backupId }
          })
        ).status,
        200
      );
      assert.equal((await col.findOne({ _id: id })).reason, text);
      const large = Buffer.alloc(21 * 1024 * 1024, 0x61).toString("base64");
      assert.equal(
        (
          await call("/api/admin/code-editor/upload", {
            method: "POST",
            body: { path: "over-old-upload.txt", base64: large }
          })
        ).status,
        200
      );
      assert.equal(
        (
          await call("/api/admin/code-editor/upload", {
            role: 1,
            method: "POST",
            body: { path: "denied-large.txt", base64: large }
          })
        ).status,
        413
      );
      const files = await call("/api/admin/code-editor");
      assert.equal(files.body.data.maxFile, 0);
      assert.equal(files.body.data.maxUpload, 0);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage(),
              errors = [];
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 900 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, tokens[0])), { name: "lang", value: lang, url: base });
            await page.goto(base + "/admin?tab=core&coreTab=codeEditor", { waitUntil: "networkidle0" });
            await page.waitForSelector("[data-editor-host]", { visible: true });
            assert.equal(
              await page.$eval("[data-editor-host]", host => Boolean(host.closest(".app-editor-modal"))),
              false
            );
            assert.equal(await page.evaluate(() => App.adminEditorUnlimited), true);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            await page.goto(base + "/admin?tab=core&coreTab=explorer", { waitUntil: "networkidle0" });
            await page.waitForSelector("[data-db-explorer] input[type=search]");
            const searches = await page.$$("[data-db-explorer] input[type=search]");
            await searches[1].type("wallettransactions");
            await page.waitForFunction(() =>
              [...document.querySelectorAll("[data-db-explorer] tbody tr a")].some(
                a => a.textContent === "wallettransactions"
              )
            );
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-db-explorer] tbody tr a")]
                .find(a => a.textContent === "wallettransactions")
                .click()
            );
            await page.waitForSelector("[data-db-documents] tbody tr a");
            await page.click("[data-db-documents] tbody tr a");
            await page.waitForSelector("[data-db-document-detail] pre", { visible: true });
            assert.equal(await page.$(".app-editor-modal.show"), null);
            await page.$eval("[data-db-edit-document]", button => button.click());
            const modal = ".app-editor-modal.show [data-db-document-dialog]";
            await page.waitForSelector(modal + " [data-db-editor-mode]", { visible: true });
            await page.select(modal + " [data-db-editor-mode]", "json");
            await page.waitForSelector(modal + " [data-db-editor-json]", { visible: true });
            assert.equal(
              await page.$eval(".app-editor-modal.show pre", pre => pre.textContent.includes("a".repeat(160000))),
              true
            );
            assert.equal(await page.$$eval(".app-editor-modal.show .text-warning", nodes => nodes.length), 0);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            if (lang === "vi" && theme === "light" && width === 390) {
              await page.$eval(
                modal + " [data-db-editor-json]",
                (field, value) => {
                  field.value = JSON.stringify({ reason: value });
                },
                changed
              );
              await page.evaluate(() =>
                [...document.querySelectorAll(".app-editor-modal.show button")]
                  .find(button => button.textContent === App.t("database_explorer.save_patch"))
                  .click()
              );
              await page.waitForSelector(".swal2-confirm", { visible: true });
              await page.click(".swal2-confirm");
              await page.waitForFunction(() => !document.querySelector(".app-editor-modal.show"));
              assert.equal((await col.findOne({ _id: id })).reason, changed);
              await col.updateOne({ _id: id }, { $set: { reason: text } });
            }
            assert.deepEqual(errors, [], lang + "/" + theme + "/" + width);
            await context.close();
          }
      console.log(
        "Verified >20 MiB Admin upload, large protected-document CAS/restore/audit and twelve inline-code/modal-document layouts"
      );
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
);
