"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Incident = require("../../models/Incident");
const Batch = require("../../models/IncidentBatch");
const Attempt = require("../../models/IncidentAttempt");
const ops = require("../../services/incidentWorkspace");
const trash = require("../../services/trash");
const uri = process.env.ADMIN_ROADMAP_MONGO_URI || process.env.MONGO_URI || "";

test(
  "bulk incidents above 5,000 use bounded, resumable chunks and recoverable trash",
  {
    timeout: 180000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:(37317\/app_ci_admin_roadmap|27017\/app_ci)$/.test(uri)
  },
  async t => {
    await mongoose.connect(uri, { dbName: "app_ci_incident_bulk_trash" });
    await mongoose.connection.dropDatabase();
    const req = { user: { _id: new mongoose.Types.ObjectId(), role: "admin", name: "Bulk fixture" } };
    try {
      await Promise.all([
        Incident.init(),
        Batch.init(),
        Attempt.init(),
        require("../../models/IncidentEvent").init(),
        require("../../models/AuditLog").init()
      ]);
      const rows = await Incident.insertMany(
        Array.from({ length: 5103 }, (_, i) => ({
          fingerprint: "bulk-trash-" + i,
          title: "Bulk fixture " + i,
          host: "bulk-trash-fixture",
          status: "open"
        }))
      );
      const status = await ops.previewBatch(req, {
        all: true,
        filters: { host: "bulk-trash-fixture" },
        status: "resolved"
      });
      assert.equal(status.total, 5103);
      assert.equal(status.chunked, true);
      assert.equal((await Batch.findById(status.id)).selection.length, 0, "selection stays bounded");
      await assert.rejects(ops.applyBatch(req, status.id), { statusCode: 400 });
      const first = await ops.applyBatch(req, status.id, { step: 0 });
      assert.equal(first.updated, 100);
      assert.equal(first.done, false);
      assert.deepEqual(
        await ops.applyBatch(req, status.id, { step: 0 }),
        first,
        "lost response replay cannot process another chunk"
      );
      await Incident.updateOne({ _id: rows[101]._id }, { $inc: { count: 1 } });
      await Attempt.create({
        incident: rows[102]._id,
        runbook: "fixture",
        status: "running",
        expiresAt: new Date(Date.now() + 60000)
      });
      let progress = first;
      while (!progress.done) progress = await ops.applyBatch(req, status.id, { step: progress.step });
      assert.equal(progress.updated, 5101);
      assert.equal(progress.skipped, 2);
      assert.equal(await Incident.countDocuments({ status: "open" }), 2);

      const plan = await ops.previewBatch(req, { action: "trash", all: true, filters: { host: "bulk-trash-fixture" } });
      assert.equal(plan.total, 5101, "active incidents excluded at preview");
      await assert.rejects(
        ops.applyBatch({ user: { ...req.user, _id: new mongoose.Types.ObjectId() } }, plan.id, { step: 0 }),
        { statusCode: 409 }
      );
      await Incident.updateOne({ _id: rows[200]._id }, { $inc: { count: 1 } });
      const moved = await ops.applyBatch(req, plan.id, { step: 0 });
      assert.equal(moved.updated, 100);
      const tombstone = await Incident.findById(rows[0]._id).select("+_trash").lean();
      assert.ok(tombstone._trash.id);
      assert.equal(tombstone._trash.snapshot.title, rows[0].title);
      assert.equal(await Incident.countDocuments({ _trash: { $exists: true } }), 100);
      assert.deepEqual(await ops.applyBatch(req, plan.id, { step: 0 }), moved);
      t.mock.method(require("../../models/AuditLog"), "create", async () => {
        throw new Error("fixture audit outage");
      });
      await assert.rejects(ops.applyBatch(req, plan.id, { step: moved.step }), { statusCode: 503 });
      assert.equal(
        await Incident.countDocuments({ _trash: { $exists: true } }),
        100,
        "audit failure rolls back the chunk"
      );
      t.mock.restoreAll();
      progress = moved;
      while (!progress.done) progress = await ops.applyBatch(req, plan.id, { step: progress.step });
      assert.equal(progress.updated, 5100);
      assert.equal(progress.skipped, 1, "changed incidents remain available for investigation");
      assert.equal(await Incident.countDocuments({ _trash: { $exists: true } }), 5100);
      await trash.act(req, "core.incidents", tombstone._trash.id, "restore");
      assert.equal((await Incident.findById(rows[0]._id).select("+_trash").lean())._trash, undefined);
      await assert.rejects(
        ops.previewBatch(
          { user: { _id: req.user._id, role: "user", permissions: { admin: ["incidents.write"] } } },
          { action: "trash", all: true }
        ),
        { statusCode: 403 }
      );
    } finally {
      t.mock.restoreAll();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
