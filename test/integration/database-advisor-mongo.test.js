"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const advisor = require("../../services/databaseAdvisor");
const uri = process.env.DB5_TEST_MONGO_URI || "";

test(
  "DB5 isolated Mongo queryPlanner and paginated index usage contain no document data",
  {
    skip: uri ? false : "disposable DB5_TEST_MONGO_URI required",
    timeout: 90000
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37059\/db5_ci\?/.test(uri)) throw Error("Refuse non-disposable MongoDB URI");
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    const connection = mongoose.connection;
    const db = connection.db;
    const collection = db.collection("db5_records");
    const originalSecret = "DB5_PRIVATE_NEVER_RETURN";
    try {
      await db.dropDatabase();
      await collection.insertMany(
        Array.from({ length: 80 }, (_, i) => ({
          status: i % 2 ? "pending" : "ready",
          sequence: i,
          apiToken: originalSecret
        }))
      );
      await collection.createIndex({ status: 1 }, { name: "status_1" });
      await collection.createIndex({ sequence: 1 }, { name: "private_token_metrics" });
      await collection.find({ sequence: 12 }).hint("private_token_metrics").toArray();
      const scope = { database: db.databaseName, collection: "db5_records" };
      const explain = await advisor.explain(
        { ...scope, conditions: [{ field: "status", op: "eq", type: "string", value: "ready" }] },
        connection
      );
      assert.equal(explain.execution, "planner_only");
      assert.equal(explain.sampleDocumentsReturned, 0);
      assert.ok(explain.plan.stages.length > 0);
      assert.ok(explain.plan.indexScan);
      // MongoDB may select the _id sort index even when status_1 exists.
      // Report only what the actual planner selected, never assume an index hint.
      assert.ok(explain.plan.indexes.length > 0);
      assert.doesNotMatch(JSON.stringify(explain), /DB5_PRIVATE_NEVER_RETURN/);
      assert.doesNotMatch(JSON.stringify(explain), /queryPlanner|parsedQuery|winningPlan|apiToken/);
      const options = { sort: [{ field: "sequence", direction: -1 }], fields: ["sequence"], limit: 2 };
      const exact = await advisor.explain(
        {
          ...scope,
          ...options,
          conditions: { join: "and", conditions: [{ field: "status", op: "eq", type: "string", value: "ready" }] }
        },
        connection
      );
      const native = await collection
        .find(
          { $and: [{ status: "ready" }] },
          {
            projection: { _id: 1, sequence: 1 },
            sort: { sequence: -1, _id: -1 },
            limit: 3,
            allowDiskUse: false
          }
        )
        .explain("queryPlanner");
      assert.deepEqual(
        exact.plan,
        advisor.inspectPlan(native.queryPlanner.winningPlan.queryPlan || native.queryPlanner.winningPlan)
      );
      const usage = await advisor.usage({ ...scope, cursor: "0", limit: "1" }, connection);
      assert.equal(usage.items.length, 1);
      assert.equal(usage.nextCursor, "1");
      assert.ok(usage.total >= 2);
      assert.ok(["available", "unavailable"].includes(usage.usageStatus));
      assert.equal(usage.scope, "node_local");
      const next = await advisor.usage({ ...scope, cursor: "1", limit: "20" }, connection);
      assert.ok(next.items.length >= 1);
      assert.equal(next.nextCursor, null);
      const redacted = next.items.find(item => item.name === "(redacted)");
      assert.ok(redacted.accesses > 0);
      assert.ok(Number.isFinite(Date.parse(redacted.since)));
      assert.doesNotMatch(JSON.stringify(next), /DB5_PRIVATE_NEVER_RETURN|apiToken/);
      await assert.rejects(
        advisor.explain(
          { ...scope, conditions: [{ field: "apiToken", op: "eq", type: "string", value: originalSecret }] },
          connection
        ),
        e => e.statusCode === 400
      );
      await assert.rejects(
        advisor.usage({ ...scope, cursor: "1000000", limit: "1" }, connection),
        e => e.statusCode === 400
      );
      assert.equal(await collection.countDocuments(), 80);
      assert.equal((await collection.findOne({ status: "ready" })).apiToken, originalSecret);
    } finally {
      await db.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
