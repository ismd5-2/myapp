"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Decimal128, Long, ObjectId } = require("bson");
const mongoose = require("mongoose");
const wb = require("../../services/databaseWorkbench");
const Audit = require("../../models/AuditLog");

const uri = process.env.DB3_TEST_MONGO_URI || "";
test(
  "DB3 isolated MongoDB query/aggregation/index CRUD with audit and guardrails",
  {
    skip: uri ? false : "requires disposable DB3_TEST_MONGO_URI"
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37039\/db3_ci\?/.test(uri)) throw Error("Not an isolated DB3 test URI");
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    const db = mongoose.connection;
    const col = db.db.collection("db3_records");
    const scope = { database: db.db.databaseName, collection: col.collectionName };
    const req = body => ({ body: { ...scope, ...body }, user: { _id: new ObjectId() }, id: "db3-test" });
    try {
      await db.dropDatabase();
      await col.insertMany([
        {
          name: "Apple",
          status: "ready",
          price: 4,
          secretKey: "never-disclose",
          city: "Đà Nẵng",
          archivedAt: null,
          serial: Long.fromString("9223372036854775807")
        },
        { name: "Apricot", status: "ready", price: 6, token: "never-disclose2" },
        {
          name: "Banana",
          status: "done",
          price: 8,
          archivedAt: [null],
          amount: Decimal128.fromString("1.00000000000001")
        }
      ]);
      const result = await wb.query(
        { ...scope, conditions: [{ field: "name", op: "prefix", type: "string", value: "Ap" }], limit: 1 },
        db
      );
      assert.equal(result.items.length, 1);
      assert.equal(result.nextCursor, "1");
      assert.equal(result.items[0].document.secretKey, "[REDACTED]");
      const page2 = await wb.query(
        {
          ...scope,
          conditions: [{ field: "name", op: "prefix", type: "string", value: "Ap" }],
          cursor: result.nextCursor,
          limit: 1
        },
        db
      );
      assert.equal(page2.items.length, 1);
      assert.equal(page2.nextCursor, null);
      assert.notEqual(page2.items[0].id, result.items[0].id);
      const selected = await wb.query(
        {
          ...scope,
          conditions: {
            join: "or",
            conditions: [
              {
                join: "and",
                conditions: [
                  { field: "serial", op: "eq", type: "long", value: "9223372036854775807" },
                  { field: "city", op: "prefix", type: "string", value: "Đà" }
                ]
              },
              { field: "amount", op: "eq", type: "decimal128", value: "1.00000000000001" }
            ]
          },
          fields: ["name"],
          sort: [{ field: "price", direction: -1 }]
        },
        db
      );
      assert.deepEqual(
        selected.items.map(item => item.document.name),
        ["Banana", "Apple"]
      );
      for (const item of selected.items) {
        assert.deepEqual(Object.keys(item.document).sort(), ["_id", "name"]);
        assert.equal(item.editable, false);
      }
      for (const [op, name] of [
        ["is_null", "Apple"],
        ["is_missing", "Apricot"]
      ]) {
        const result = await wb.query({ ...scope, conditions: [{ field: "archivedAt", op }] }, db);
        assert.deepEqual(
          result.items.map(item => item.document.name),
          [name]
        );
      }

      const aggregate = await wb.aggregate(
        {
          ...scope,
          conditions: [{ field: "status", op: "eq", type: "string", value: "ready" }],
          metric: "avg",
          metricField: "price",
          groupBy: "status"
        },
        db
      );
      assert.equal(aggregate.items.length, 1);
      assert.equal(aggregate.items[0].group, "ready");
      assert.equal(aggregate.items[0].count, 2);
      assert.equal(aggregate.items[0].value, 5);
      const counts = await wb.aggregate({ ...scope, metric: "count" }, db);
      assert.equal(counts.items[0].count, 3);
      assert.equal(counts.items[0].value, null);
      await assert.rejects(
        wb.query(
          { ...scope, conditions: [{ field: "secretKey", op: "eq", type: "string", value: "never-disclose" }] },
          db
        ),
        error => error.statusCode === 400
      );
      await assert.rejects(
        wb.aggregate({ ...scope, metric: "sum", metricField: "$out" }, db),
        error => error.statusCode === 400
      );

      await col.createIndex({ status: 1 }, { name: "status_existing" });
      const keys = [
        { field: "status", direction: 1 },
        { field: "price", direction: -1 }
      ];
      const indexName = wb.generatedName(wb.keys(keys));
      const before = await wb.indexes(scope, db);
      assert.ok(before.items.some(x => x.name === "_id_"));
      const preview = await wb.previewIndex({ ...scope, keys }, db);
      assert.equal(preview.status, "ready");
      assert.equal(preview.estimatedDocuments, 3);
      assert.deepEqual(preview.namespace, scope);
      assert.deepEqual(preview.fields, keys);
      assert.equal(preview.matches.find(match => match.name === "status_existing").relation, "existing_prefix");
      await assert.rejects(wb.modify(req({ keys, confirm: "wrong" }), "create", db), error => error.statusCode === 400);
      const auditBefore = await Audit.countDocuments({ resource: "database" });
      const created = await wb.modify(req({ keys, confirm: indexName }), "create", db);
      assert.equal(created.name, indexName);
      assert.equal(created.status, "completed");
      assert.equal(created.auditRecorded, true);
      let indexes = await wb.indexes(scope, db);
      assert.ok(indexes.items.some(x => x.name === indexName && x.managed));
      assert.equal((await wb.previewIndex({ ...scope, keys }, db)).status, "already_exists");
      await assert.rejects(wb.modify(req({ name: "_id_", confirm: "_id_" }), "drop", db));
      assert.equal(await Audit.countDocuments({ resource: "database" }), auditBefore + 1);
      const dropped = await wb.modify(req({ name: indexName, confirm: indexName }), "drop", db);
      assert.equal(dropped.status, "completed");
      indexes = await wb.indexes(scope, db);
      assert.ok(!indexes.items.some(x => x.name === indexName));
      assert.equal(await Audit.countDocuments({ resource: "database" }), auditBefore + 2);
      const originalCreate = Audit.create;
      Audit.create = async () => {
        throw Error("audit offline");
      };
      try {
        await assert.rejects(wb.modify(req({ keys, confirm: indexName }), "create", db), /audit offline/);
      } finally {
        Audit.create = originalCreate;
      }
      indexes = await wb.indexes(scope, db);
      assert.ok(!indexes.items.some(x => x.name === indexName), "failed audit must not cause index creation");
    } finally {
      await db.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
