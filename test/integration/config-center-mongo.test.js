const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const center = require("../../services/configCenter");
const Config = require("../../models/Config");
const Plan = require("../../models/ConfigPlan");
const Change = require("../../models/ConfigChange");
const Audit = require("../../models/AuditLog");
const config = require("../../services/config");
test(
  "configuration plans commit audited groups, fence stale edits and preserve masked secrets/history",
  {
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci replica"
  },
  async t => {
    await mongoose.connect(process.env.MONGO_URI.replace(/app_ci$/, "app_ci_nc_config_center"));
    const req = {
      user: { _id: new mongoose.Types.ObjectId(), role: "admin", name: "Config fixture" },
      get: () => "fixture"
    };
    const fixtureSecret = "nc-fixture-secret-never-return";
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Config.init(), Plan.init(), Change.init(), Audit.init()]);
      await Config.create([
        { key: "custom_number", value: 1, type: "number" },
        { key: "custom_bool", value: false, type: "boolean" }
      ]);
      await config.load();
      await assert.rejects(center.list({ user: { role: "user" } }), { statusCode: 403 });
      const keys = [];
      let cursor;
      do {
        const result = await center.list(req, { limit: 7, ...(cursor ? { cursor } : {}) });
        keys.push(...result.items.map(x => x.key));
        cursor = result.nextCursor;
      } while (cursor);
      assert.equal(new Set(keys).size, keys.length);
      assert.ok(keys.includes("backup_upload_max_bytes"));
      assert.ok(keys.includes("custom_number"));
      const source = await Config.findOne({ key: "custom_number" }).lean();
      const plan = await center.preview(req, {
        changes: [
          { key: "custom_number", value: 1.25, type: "number", revision: 0, updatedAt: source.updatedAt },
          { key: "custom_bool", value: true, type: "boolean", revision: 0 }
        ]
      });
      const original = Audit.create;
      Audit.create = async () => {
        throw new Error("config_audit_fault");
      };
      try {
        await assert.rejects(center.apply(req, plan.id, { confirmed: true }), { statusCode: 503 });
      } finally {
        Audit.create = original;
      }
      assert.equal((await Config.findOne({ key: "custom_number" })).value, 1);
      assert.equal((await Config.findOne({ key: "custom_bool" })).value, false);
      assert.equal((await Plan.findById(plan.id)).status, "preview");
      const applied = await center.apply(req, plan.id, { confirmed: true, note: "fixture" });
      assert.equal((await Config.findOne({ key: "custom_number" })).value, 1.25);
      assert.equal((await Config.findOne({ key: "custom_number" })).revision, 1);
      assert.deepEqual(await center.apply(req, plan.id, { confirmed: true }), applied);
      assert.equal(await Change.countDocuments(), 1);
      await assert.rejects(
        center.preview(req, { changes: [{ key: "custom_number", value: 3, type: "number", revision: 0 }] }),
        { statusCode: 409 }
      );
      const stale = await center.preview(req, {
        changes: [{ key: "custom_number", value: 3, type: "number", revision: 1 }]
      });
      const newer = await center.preview(req, {
        changes: [{ key: "custom_number", value: 4, type: "number", revision: 1 }]
      });
      await center.apply(req, newer.id, { confirmed: true });
      await assert.rejects(center.apply(req, stale.id, { confirmed: true }), { statusCode: 409 });
      const secretPlan = await center.preview(req, {
        changes: [{ key: "smtp_password", value: fixtureSecret, type: "string", revision: 0, secretAction: "replace" }]
      });
      assert.doesNotMatch(JSON.stringify(secretPlan), new RegExp(fixtureSecret));
      await center.apply(req, secretPlan.id, { confirmed: true });
      assert.match((await Config.findOne({ key: "smtp_password" })).value, /^v[12]\./);
      assert.equal(config.get("smtp_password"), fixtureSecret);
      assert.doesNotMatch(JSON.stringify(await center.exportBundle(req)), new RegExp(fixtureSecret));
      assert.doesNotMatch(JSON.stringify(await center.history(req)), new RegExp(fixtureSecret));
      assert.doesNotMatch(JSON.stringify(await Audit.find().lean()), new RegExp(fixtureSecret));
      const secretRow = (await center.list(req, { q: "smtp_password", sensitive: "true" })).items[0];
      assert.equal(secretRow.masked, true);
      assert.equal(secretRow.hasValue, true);
      const keep = await center.preview(req, {
        changes: [{ key: "smtp_password", value: "", type: "string", revision: 1 }]
      });
      await center.apply(req, keep.id, { confirmed: true });
      assert.equal(config.get("smtp_password"), fixtureSecret);
      const restore = await center.restorePreview(req, applied.historyId);
      await center.apply(req, restore.id, { confirmed: true });
      assert.equal((await Config.findOne({ key: "custom_number" })).value, 1);
      assert.equal((await Config.findOne({ key: "custom_bool" })).value, false);
      const other = { ...req, user: { ...req.user, _id: new mongoose.Types.ObjectId() } };
      await assert.rejects(center.apply(other, stale.id, { confirmed: true }), { statusCode: 404 });
      const expired = await center.preview(req, {
        changes: [{ key: "custom_new", value: "x", type: "string", revision: 0 }]
      });
      await Plan.updateOne({ _id: expired.id }, { $set: { expiresAt: new Date(0) } });
      await assert.rejects(center.apply(req, expired.id, { confirmed: true }), { statusCode: 409 });
      await assert.rejects(
        center.preview(req, {
          changes: [
            {
              key: "smtp_password",
              value: fixtureSecret,
              public: true,
              type: "string",
              secretAction: "replace",
              revision: 2
            }
          ]
        }),
        { statusCode: 400 }
      );
      const seat = "seo_search_console_service_account_credential";
      const consolePlan = await center.preview(req, {
        changes: [
          { key: "seo_search_console_property", value: "https://example.org/", revision: 0 },
          { key: seat, value: fixtureSecret, revision: 0 }
        ]
      });
      assert.doesNotMatch(JSON.stringify(consolePlan), new RegExp(fixtureSecret));
      await center.apply(req, consolePlan.id, { confirmed: true });
      const stored = await Config.findOne({ key: seat }).lean();
      assert.match(stored.value, /^v[12]\./);
      assert.equal(stored.public, false);
      assert.equal(config.get(seat), fixtureSecret);
      const listed = (await center.list(req, { q: seat })).items[0];
      assert.equal(listed.masked, true);
      assert.equal(listed.hasValue, true);
      assert.ok((await center.history(req, { limit: 2 })).nextCursor);
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);

test(
  "DataTables configuration persists validated overrides and pages mixed defaults and stored rows",
  { skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci replica" },
  async () => {
    const presentation = require("../../services/tablePresentation");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_datatables_config" });
    const req = { user: { _id: new mongoose.Types.ObjectId(), role: "admin" } };
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Config.init(), Change.init()]);
      const { revision } = await presentation.get();
      const expected = {
        global: { pageSize: 25 },
        sections: { website: { mode: "scroll" } },
        tables: { "admin.config-history": { mode: "page", pageSize: 100 } }
      };
      const { after } = await presentation.update({ revision, value: expected });
      assert.equal(after.revision, revision + 1);
      assert.deepEqual((await presentation.get()).value, expected);
      assert.equal(presentation.resolve(after.value, "admin.configs").mode, "scroll");
      assert.equal(presentation.resolve(after.value, "admin.config-history").pageSize, 100);
      assert.equal(presentation.resolve(after.value, "admin.users").pageSize, 25);
      await assert.rejects(presentation.update({ revision, value: expected }), { statusCode: 409 });
      await assert.rejects(presentation.update({ revision: after.revision, value: { global: { pageSize: 999 } } }), {
        statusCode: 400
      });

      await Config.insertMany(
        Array.from({ length: 102 }, (_, i) => ({
          key: ["a_table", "m_table", "z_table"][i % 3] + "_" + String(i).padStart(3, "0"),
          value: true,
          type: "boolean"
        }))
      );
      const all = [];
      let cursor;
      do {
        const batch = await center.list(req, { limit: 15, cursor });
        all.push(...batch.items.map(item => item.key));
        cursor = batch.nextCursor;
      } while (cursor);
      for (let page = 1; page <= Math.ceil(all.length / 7) + 1; page++) {
        const numbered = await center.list(req, { page, limit: 7 });
        assert.equal(numbered.total, all.length);
        assert.equal(numbered.recordsTotal, all.length);
        assert.deepEqual(
          numbered.items.map(item => item.key),
          all.slice((page - 1) * 7, page * 7)
        );
      }
      const lastFiltered = await center.list(req, { q: "z_table", page: 2, limit: 25 });
      assert.equal(lastFiltered.items.length, 9);
      assert.equal(lastFiltered.total, 34);
      assert.equal(lastFiltered.recordsTotal, all.length);
      await assert.rejects(center.list(req, { page: 1, cursor: "test" }), { statusCode: 400 });

      await Change.insertMany(
        Array.from({ length: 15 }, (_, i) => ({
          actor: req.user._id,
          note: i < 13 ? "table fixture" : "other change",
          keys: ["sample_key"],
          encrypted: "fixture-do-not-return"
        }))
      );
      const history = await center.history(req, { page: 2, limit: 10, q: "table fixture" });
      assert.equal(history.recordsTotal, 15);
      assert.equal(history.total, 13);
      assert.equal(history.items.length, 3);
      assert.ok(history.items.every(item => !Object.hasOwn(item, "encrypted")));
    } finally {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
