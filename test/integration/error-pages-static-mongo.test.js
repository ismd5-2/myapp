"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  mongoose = require("mongoose");
test(
  "published deep HTTP outage pages keep the last good file on partial sync and retry only an exact revision",
  {
    timeout: 45000,
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required"
  },
  async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "app-nc-static-")),
      target = path.join(directory, "nginx-error-pages"),
      previous = process.env.ERROR_PAGES_STATIC_DIR;
    await fs.mkdir(target);
    await fs.writeFile(path.join(target, ".error-pages-shared"), "ep3-shared-error-pages-v1\n");
    process.env.ERROR_PAGES_STATIC_DIR = target;
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_static_pages" });
    const pages = require("../../services/errorPages"),
      Model = require("../../models/ErrorPage"),
      config = require("../../services/config");
    try {
      await mongoose.connection.dropDatabase();
      await Model.init();
      await config.load();
      for (const code of [502, 503, 504]) {
        const initial = await pages.get(code),
          html = lang =>
            `<html><head><style>h1{color:#123456}</style></head><body><h1>NC-STATIC-${code}-${lang} {{title}}</h1><p>{{description}}</p></body></html>`;
        const draft = {
          ...initial.draft,
          enabled: true,
          mode: "full",
          html: { vi: html("VI"), en: html("EN") },
          css: "body{background:#f3f5f8}",
          layout: "standalone"
        };
        const saved = await pages.mutate(code, { revision: 0, draft }, null, "save", { canCode: true });
        const published = await pages.mutate(
          code,
          { revision: saved.revision, note: "Static fixture" },
          null,
          "publish",
          { canCode: true }
        );
        assert.equal(published.staticSyncPending, false);
        const file = path.join(target, code + ".html"),
          good = await fs.readFile(file, "utf8");
        assert.match(good, new RegExp(`NC-STATIC-${code}-VI`));
        assert.match(good, new RegExp(`NC-STATIC-${code}-EN`));
        assert.doesNotMatch(good, /<script|<iframe|fetch\(|XMLHttpRequest/);
        const revised = await pages.mutate(
          code,
          {
            revision: published.revision,
            draft: {
              ...draft,
              html: {
                vi: html("VI").replace("</body>", "<p>NC-REVISION-TWO</p></body>"),
                en: html("EN").replace("</body>", "<p>NC-REVISION-TWO</p></body>")
              }
            }
          },
          null,
          "save",
          { canCode: true }
        );
        // A missing file must come from the last publication even with a newer draft.
        await fs.unlink(file);
        const boot = await pages.initializeStatic();
        assert.deepEqual(boot.errors, []);
        assert.ok(boot.created.includes(code));
        assert.equal(await fs.readFile(file, "utf8"), good);
        assert.equal((await pages.get(code)).revision, revised.revision);
        const rename = fs.rename;
        let fault = true;
        const mock = t.mock.method(fs, "rename", async (from, to) => {
          if (to === file && fault) {
            fault = false;
            throw Object.assign(new Error("controlled disk failure"), { code: "ENOSPC" });
          }
          return rename(from, to);
        });
        let pending;
        try {
          pending = await pages.mutate(code, { revision: revised.revision }, null, "publish", { canCode: true });
        } finally {
          mock.mock.restore();
        }
        assert.equal(pending.staticSyncPending, true);
        const rows = await pages.list({ summaries: true });
        assert.deepEqual(
          rows.find(row => row.code === code),
          { code, published: true, static: true, staticSyncPending: true, staticPublishConfigured: true }
        );
        assert.equal(rows.find(row => row.code === "403-defense").static, false);
        assert.ok(rows.every(row => !Object.hasOwn(row, "draft") && !Object.hasOwn(row, "history")));
        assert.equal(await fs.readFile(file, "utf8"), good);
        assert.deepEqual(await pages.initializeStatic(), { created: [], errors: [] });
        assert.equal((await pages.get(code)).staticSyncPending, true);
        assert.equal(await fs.readFile(file, "utf8"), good);
        await assert.rejects(pages.syncStaticPage(code, pending.revision - 1), { statusCode: 409 });
        await pages.syncStaticPage(code, pending.revision);
        assert.equal((await pages.get(code)).staticSyncPending, false);
        assert.equal((await pages.list({ summaries: true })).find(row => row.code === code).staticSyncPending, false);
        assert.match(await fs.readFile(file, "utf8"), /NC-REVISION-TWO/);
      }
      if (process.env.NC_STATIC_EXPORT_DIR) {
        assert.equal(process.env.NC_STATIC_EXPORT_DIR, "/tmp/nc-static-export-20261113");
        await fs.mkdir(process.env.NC_STATIC_EXPORT_DIR, { recursive: true, mode: 0o700 });
        for (const code of [502, 503, 504])
          await fs.copyFile(
            path.join(target, code + ".html"),
            path.join(process.env.NC_STATIC_EXPORT_DIR, code + ".html")
          );
      }
    } finally {
      await require("../../services/backgroundWrites").drain({ assertLease() {} });
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previous === undefined) delete process.env.ERROR_PAGES_STATIC_DIR;
      else process.env.ERROR_PAGES_STATIC_DIR = previous;
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
);
