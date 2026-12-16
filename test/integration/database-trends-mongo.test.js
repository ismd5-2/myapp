"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { ObjectId, Long, Decimal128 } = require("bson");
const wb = require("../../services/databaseWorkbench");
const lab = require("../../services/databaseIndexLab");
const sampling = require("../../services/databaseIndexSampling");
const trends = require("../../services/databaseTrends");
const performance = require("../../services/databasePerformance");
const Audit = require("../../models/AuditLog");
const uri = process.env.DB3_TEST_MONGO_URI;
const labUri = process.env.DB11_TEST_MONGO_URI;
const database = "db3_ci_trends";
const scope = { database, collection: "records" };
const user = { role: "admin", _id: new ObjectId() };
const keys = [{ field: "region", direction: 1 }];
const query = { conditions: [{ field: "region", op: "eq", type: "string", value: "trial-only-value" }] };
const req = body => ({ user, body: { ...scope, ...body }, id: "db11-lab" });
async function fixture(t) {
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37039\/db3_ci\?/);
  await mongoose.connect(uri, { dbName: database, serverSelectionTimeoutMS: 5000 });
  const db = mongoose.connection.db;
  t.after(async () => {
    await db.dropDatabase();
    await mongoose.disconnect();
  });
  await db.dropDatabase();
  const col = db.collection(scope.collection);
  await col.insertMany(
    Array.from({ length: 3200 }, (_, i) => ({
      _id: i,
      region: i === 2112 ? "trial-only-value" : "other",
      amount: Long.fromString("9007199254740999"),
      fee: Decimal128.fromString("31.21"),
      secret: "never-log"
    }))
  );
  return { col, db };
}
test(
  "DB11 uses 24h namespaced shapes and DB8 counters, handles missing permissions and rejects stale index plans",
  { skip: !uri && "requires disposable DB3_TEST_MONGO_URI" },
  async t => {
    const { col, db } = await fixture(t);
    const at = new Date();
    const counters = await col.aggregate([{ $indexStats: {} }]).toArray();
    await sampling.save({ ...scope, col, counters, state: "available", at });
    await sampling.save({ ...scope, state: "permission", at: new Date(+at - sampling.HOUR) });
    const stored = db.collection("admin_database_performance_history");
    const shape = performance.queryShape("find", { find: "records", filter: { region: "trial-only-value" } }, database);
    const slow = { ...shape, lastAt: at.toISOString(), maxMs: 180, p95Ms: 140 };
    await stored.insertMany(
      [0, 1].map(n => ({
        at: new Date(+at - n),
        expiresAt: new Date(+at + 86400000),
        rows: [
          slow,
          { ...slow, maxMs: 700, namespace: undefined },
          { ...slow, maxMs: 500, namespace: performance.namespaceId("other", "records") },
          { ...slow, maxMs: 789, lastAt: new Date(+at - 90000000).toISOString() }
        ]
      }))
    );
    const report = await trends.report(scope);
    assert.equal(report.slow.items.length, 1);
    assert.equal(report.slow.items[0].samples, 2);
    assert.equal(report.slow.items[0].maxMs, 180);
    assert.equal(report.windows[0].samples, 2);
    assert.equal(report.windows[1].items[0].complete, false);
    assert.equal(report.windows[0].issues.at(-1).reason, "permission");
    assert.doesNotMatch(JSON.stringify(report), /never-log|trial-only-value|127\.0\.0\.1|localhost/);
    const preview = await wb.previewIndex({ ...scope, keys });
    await col.createIndex({ extra: 1 });
    await assert.rejects(wb.modify(req({ keys, confirm: preview.name, revision: preview.revision }), "create"), {
      i18nKey: "database_trends.plan_changed"
    });
    assert.equal(await col.indexExists(preview.name), false);
    const latest = await wb.previewIndex({ ...scope, keys });
    const result = await wb.modify(req({ keys, confirm: latest.name, revision: latest.revision }), "create");
    assert.equal(result.verified, true);
    assert.equal((await Audit.findOne({ action: "database.index_create_requested" })).metadata.verified, true);
  }
);
test(
  "DB11 rehearses create and drop only on a second replica set, verifies exact results and cleans up after cancellation",
  { skip: !(uri && labUri) && "requires isolated DB3 and DB11 MongoDB replica sets", timeout: 90000 },
  async t => {
    assert.equal(labUri, "mongodb://127.0.0.1:37119/myapp_db11_lab?directConnection=true");
    const { col } = await fixture(t);
    const previous = process.env.DATABASE_INDEX_LAB_URI;
    const client = new mongoose.mongo.MongoClient(labUri);
    t.after(async () => {
      if (previous === undefined) delete process.env.DATABASE_INDEX_LAB_URI;
      else process.env.DATABASE_INDEX_LAB_URI = previous;
      await client.close();
    });
    const scratch = async () =>
      client
        .db()
        .listCollections({ name: /^trial_/ }, { nameOnly: true })
        .toArray();
    const initial = await scratch();
    const { name, revision } = await wb.previewIndex({ ...scope, keys });
    const trial = req({ operation: "create", keys, query, revision });
    delete process.env.DATABASE_INDEX_LAB_URI;
    await assert.rejects(lab.rehearse(trial), { i18nKey: "database_trends.lab_disabled" });
    process.env.DATABASE_INDEX_LAB_URI = uri.replace("/db3_ci?", "/myapp_db11_lab?");
    await assert.rejects(lab.rehearse(trial), { i18nKey: "database_trends.lab_separation" });
    process.env.DATABASE_INDEX_LAB_URI = labUri;
    const report = await lab.rehearse(trial);
    assert.equal(report.verified, true);
    assert.equal(report.documents, 3200);
    assert.equal(report.before.returned, 1);
    assert.equal(report.after.returned, 1);
    assert.ok(report.before.documents > report.after.documents);
    assert.ok(report.after.indexes.includes(name));
    assert.ok(report.before.elapsedMs >= 0 && report.after.elapsedMs >= 0);
    assert.equal(report.after.runs, 3);
    assert.equal(await col.indexExists(name), false);
    assert.deepEqual(await scratch(), initial);
    t.diagnostic(JSON.stringify(report));
    const created = await wb.modify(req({ keys, confirm: name, revision }), "create");
    assert.equal(created.verified, true);
    const [index] = (await wb.indexes(scope)).items.filter(i => i.name === name);
    const drop = await lab.rehearse(req({ operation: "drop", name, revision: index.revision, query }));
    assert.ok(drop.before.documents < drop.after.documents);
    assert.equal(await col.indexExists(name), true);
    const controller = new AbortController();
    const original = Audit.create;
    try {
      Audit.create = async data => {
        const audit = await original.call(Audit, data);
        setTimeout(() => controller.abort(), 5);
        return audit;
      };
      await assert.rejects(
        lab.rehearse(req({ operation: "drop", name, revision: index.revision, query }), undefined, controller.signal)
      );
    } finally {
      Audit.create = original;
    }
    assert.equal(await col.countDocuments(), 3200);
    assert.deepEqual(await scratch(), initial);
    const logs = await Audit.find({ action: "database.index_rehearsal" }).lean();
    assert.equal(logs.filter(row => row.metadata.status === "completed").length, 2);
    assert.equal(logs.filter(row => row.metadata.status === "failed").length, 1);
    assert.doesNotMatch(JSON.stringify([logs, report]), /trial-only-value|never-log|mongodb:\/\//);
    await col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 15 });
    await assert.rejects(lab.rehearse(req({ operation: "drop", name, revision: index.revision, query })), {
      i18nKey: "database_trends.lab_unsupported"
    });
  }
);
