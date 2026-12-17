"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { ObjectId } = require("bson");
const lib = require("../../services/databaseQueryLibrary");
const Template = require("../../models/DatabaseQueryTemplate");
const Audit = require("../../models/AuditLog");
const uri = process.env.DB3_TEST_MONGO_URI;
test(
  "DB7 templates enforce scope, sharing, parametric history, revocation and masked export",
  { skip: !uri && "needs disposable DB3 replica" },
  async t => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37039\/db3_ci\?/);
    await mongoose.connect(uri, { dbName: "db3_ci_library" });
    const db = mongoose.connection;
    t.after(async () => {
      await db.dropDatabase();
      await mongoose.disconnect();
    });
    await db.dropDatabase();
    const scope = { database: db.db.databaseName, collection: "events" };
    const col = db.db.collection(scope.collection);
    const now = Date.now();
    await col.insertMany([
      { _id: 1, time: new Date(now - 86400000), status: "error", apiKey: "private-key", memo: "personal" },
      { _id: 2, time: new Date(now - 200), status: "error", apiKey: "very-private", memo: "personal" },
      { _id: 3, time: new Date(now - 300), status: "info" }
    ]);
    const owner = { _id: new ObjectId(), role: "admin" };
    const other = { _id: new ObjectId(), role: "user", permissions: { admin: ["database.query.read"] } };
    const query = {
      conditions: {
        join: "and",
        conditions: [
          { field: "status", op: "eq", type: "string", value: "error" },
          { field: "time", op: "last24h" },
          { field: "memo", op: "eq", type: "string", value: "personal" }
        ]
      },
      sort: [{ field: "time", direction: 1 }]
    };
    const req = (body, user = owner) => ({ user, id: "db7-test", body: { ...scope, ...body } });
    const change = (action, body, user) => lib.change(req(body, user), action, db);
    const name = "Lỗi VPS 24 giờ qua";
    const template = await change("save", { name, ...query });
    const ref = { id: template.id };
    assert.equal(template.shared, false);
    assert.equal((await lib.list(other, scope, db)).items.length, 0);
    await assert.rejects(lib.open(other, { ...scope, ...ref }, db), { statusCode: 404 });
    await assert.rejects(change("save", { name, ...query, shared: true }, other), { statusCode: 403 });
    await change("share", { ...ref, shared: true });
    const visible = await lib.open(other, { ...scope, ...ref }, db);
    assert.equal(visible.query.conditions.conditions[2].parameter, "p1");
    assert.equal(visible.query.conditions.conditions[1].op, "last24h");
    await assert.rejects(change("rename", { ...ref, name: "attempt" }, other), { statusCode: 403 });
    await change("rename", { ...ref, name: "New label" });
    await change("favorite", { ...ref, favorite: true }, other);
    assert.equal((await lib.list(owner, { ...scope, kind: "favorites" }, db)).items.length, 0);
    assert.equal((await lib.list(other, { ...scope, kind: "favorites" }, db)).items[0].name, "New label");
    const copied = await change("copy", { ...ref, name }, other);
    assert.equal(copied.shared, false);
    await lib.remember(other, { ...scope, ...query, clock: { at: now } });
    const history = await lib.list(other, { ...scope, kind: "history" }, db);
    assert.equal(history.items.length, 1);
    assert.equal((await lib.list(owner, { ...scope, kind: "history" }, db)).items.length, 0);
    assert.doesNotMatch(JSON.stringify(await Template.find().lean()), /personal|very-private|private-key/);
    const run = { ...query, templateId: template.id, clock: { at: now } };
    await assert.rejects(lib.exportSmall(req(run, other), db), { statusCode: 403 });
    other.permissions.admin.push("database.export");
    const exported = await lib.exportSmall(req(run, other), db);
    assert.deepEqual(
      exported.items.map(row => row._id),
      [1, 2]
    );
    assert.equal(exported.items[0].apiKey, "[REDACTED]");
    assert.equal((await lib.exportSmall(req({ ...run, clock: { at: now + 1 } }, other), db)).items.length, 1);
    const selected = await lib.exportSmall(req({ ...run, q: "2", fields: ["status"] }, other), db);
    assert.deepEqual(Object.keys(selected.items[0]).sort(), ["_id", "status"]);
    assert.doesNotMatch(JSON.stringify(await Audit.find().lean()), /personal|very-private|private-key/);
    await change("share", { ...ref, shared: false });
    await assert.rejects(lib.validateRun(other, { ...scope, ...run }), { statusCode: 404 });
    await change("delete", { id: copied.id }, other);
    other.permissions.admin = ["database.export"];
    await assert.rejects(lib.validateRun(other, { ...scope, ...run }), { statusCode: 403 });
    await assert.rejects(lib.exportSmall(req(run, other), db), { statusCode: 403 });
    await assert.rejects(lib.list(other, scope, db), { statusCode: 403 });
    await col.insertOne({
      _id: 4,
      key: "apiToken",
      value: "secret-raw",
      labels: [
        { key: "password", value: "private" },
        { key: "title", value: "public" }
      ]
    });
    const projected = await lib.exportSmall(req({ q: "4", fields: ["value", "labels.value"] }), db);
    assert.deepEqual(JSON.parse(JSON.stringify(projected.items[0])), {
      _id: 4,
      value: "[REDACTED]",
      labels: [{ value: "[REDACTED]" }, { value: "public" }]
    });
    await col.insertMany(Array.from({ length: 1001 }, (_, i) => ({ _id: 10 + i, n: i })));
    await assert.rejects(lib.exportSmall(req({}), db), { statusCode: 413 });
  }
);
