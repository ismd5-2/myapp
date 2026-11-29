"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  path = require("node:path"),
  { execFile } = require("node:child_process"),
  { promisify } = require("node:util"),
  mongoose = require("mongoose");
const dispatch = require("../../services/repairDispatch"),
  Node = require("../../models/VpsNode"),
  User = require("../../models/User"),
  Dispatch = require("../../models/RepairDispatch"),
  Audit = require("../../models/AuditLog"),
  Run = require("../../models/RepairRun");
test(
  "two real node processes route preview/execute only to A and refuse offline, stale-release or changed-revision A",
  {
    timeout: 45000,
    skip: process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" && "disposable replica required"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_two_node_dispatch" });
    const sha = "e".repeat(40);
    const worker = id =>
      promisify(execFile)(
        process.execPath,
        [path.join(__dirname, "../helpers/repair-node-worker.cjs"), String(id), sha],
        { env: process.env, timeout: 10000 }
      );
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([Node.init(), Dispatch.init(), Audit.init(), Run.init()]);
      const user = await User.create({
          username: "two_node_fixture",
          email: "two-node@example.invalid",
          name: "Fixture",
          role: "admin",
          passwordHash: "unused"
        }),
        req = { user, get: () => "" };
      const node = n =>
        Node.create({
          enrollmentKey: "nc-fixture-" + n,
          label: "Fixture " + n,
          role: "app",
          environment: "test",
          address: "192.0.2." + n,
          username: "fixture",
          fingerprint: "fixture",
          publicKey: "fixture",
          connectionEncrypted: "test-only-unused",
          state: "active",
          activeRegistration: true,
          revision: 1,
          lastSeenAt: new Date(),
          observed: { release: { sha } }
        });
      const a = await node(41),
        b = await node(42),
        enqueue = (action, more = {}) =>
          dispatch.enqueue(req, { target: String(a._id), sourceSha: sha, action, ...more });
      const preview = await enqueue("preview", { tool: "cache_rebuild" });
      await worker(b._id);
      assert.equal((await dispatch.detail(req, preview.id)).status, "queued");
      await worker(a._id);
      const prepared = await dispatch.detail(req, preview.id);
      assert.equal(prepared.status, "completed");
      assert.equal((await Run.findById(prepared.result.id).lean()).plan.nodeTarget, String(a._id));
      await assert.rejects(enqueue("execute", { runId: prepared.result.id }), { statusCode: 400 });
      const command = await enqueue("execute", { runId: prepared.result.id, confirmed: true });
      await worker(b._id);
      assert.equal(await mongoose.connection.db.collection("nc_dispatch_effects").countDocuments(), 0);
      await worker(a._id);
      assert.equal((await dispatch.detail(req, command.id)).result.executedOn, String(a._id));
      assert.equal(await mongoose.connection.db.collection("nc_dispatch_effects").countDocuments(), 1);
      const changed = await enqueue("catalog");
      await Node.updateOne({ _id: a._id }, { $inc: { revision: 1 } });
      await worker(a._id);
      assert.equal((await dispatch.detail(req, changed.id)).status, "failed");
      await assert.rejects(enqueue("execute", { runId: prepared.result.id, confirmed: true }), {
        statusCode: 409
      });
      await Node.updateOne({ _id: a._id }, { $set: { lastSeenAt: new Date(Date.now() - 100000) } });
      await assert.rejects(enqueue("catalog"), { statusCode: 409 });
      await worker(b._id);
      assert.equal(await mongoose.connection.db.collection("nc_dispatch_effects").countDocuments(), 1);
      await Node.updateOne(
        { _id: a._id },
        { $set: { lastSeenAt: new Date(), "observed.release.sha": "a".repeat(40) } }
      );
      await assert.rejects(enqueue("catalog"), { statusCode: 409 });
    } finally {
      await dispatch.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
