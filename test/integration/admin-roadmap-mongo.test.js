"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Incident = require("../../models/Incident");
const IncidentAttempt = require("../../models/IncidentAttempt");
const IncidentEvent = require("../../models/IncidentEvent");
const CoreJob = require("../../models/CoreJob");
const ops = require("../../services/incidentWorkspace");
const incidents = require("../../services/incidents");
const queue = require("../../services/jobQueue");
const uri = process.env.ADMIN_ROADMAP_MONGO_URI || "";

test(
  "Admin workspace groups, previews 3,100 statuses, resumes receipts and removes only failed jobs",
  {
    timeout: 90000,
    skip: uri !== "mongodb://127.0.0.1:37317/app_ci_admin_roadmap"
  },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_admin_roadmap" });
    try {
      await Promise.all([
        Incident.init(),
        CoreJob.init(),
        IncidentEvent.init(),
        IncidentAttempt.init(),
        require("../../models/IncidentGroup").init(),
        require("../../models/IncidentBatch").init(),
        require("../../models/AuditLog").init()
      ]);
      const req = { user: { _id: new mongoose.Types.ObjectId(), role: "admin" }, headers: {} };
      const outsider = { user: { _id: new mongoose.Types.ObjectId(), role: "admin" }, headers: {} };
      const payload = id => ({
        host: "workspace-fixture",
        module: "database",
        path: "/api/work/" + id,
        method: "GET",
        statusCode: 503,
        message: "workspace error",
        error: { name: "MongoNetworkError", message: "MongoDB connect timeout requestId=" + id }
      });
      const first = await incidents.capture(payload(10));
      const second = await incidents.capture(payload(11));
      await assert.rejects(ops.propose(req, { filters: { status: { $ne: "ignored" } } }), { statusCode: 400 });
      const proposals = await ops.propose(req, { filters: { host: "workspace-fixture" } });
      assert.equal(proposals.groups.length, 1);
      assert.equal(proposals.groups[0].records, 2);
      await ops.approve(req, proposals.groups[0]);
      const grouped = await incidents.list({ view: "groups", host: "workspace-fixture" });
      assert.equal(grouped.total, 1);
      assert.equal(grouped.recordTotal, 2);
      assert.equal(grouped.items[0].count, 2);
      const third = await incidents.capture(payload(12));
      assert.equal((await incidents.list({ view: "groups", host: "workspace-fixture" })).items[0].count, 3);
      assert.equal((await incidents.list({ group: proposals.groups[0].key })).total, 3);
      await ops.split(req, proposals.groups[0].key);
      assert.equal((await incidents.list({ view: "groups", host: "workspace-fixture" })).total, 3);
      assert.equal(await IncidentEvent.countDocuments({ incident: { $in: [first._id, second._id, third._id] } }), 3);

      await Incident.insertMany(
        Array.from({ length: 3100 }, (_, i) => ({
          fingerprint: "bulk-" + i,
          title: "bulk " + i,
          host: "batch-fixture",
          status: "open"
        }))
      );
      const plan = await ops.previewBatch(req, {
        all: true,
        filters: { host: "batch-fixture" },
        status: "resolved",
        note: "fixture"
      });
      assert.equal(plan.total, 3100);
      await assert.rejects(ops.applyBatch(outsider, plan.id), { statusCode: 409 });
      const [one, two] = await Incident.find({ host: "batch-fixture" }).limit(2).lean();
      await Incident.updateOne({ _id: one._id }, { $inc: { count: 1 } });
      await IncidentAttempt.create({
        incident: two._id,
        runbook: "sample",
        status: "running",
        expiresAt: new Date(Date.now() + 60000)
      });
      const result = await ops.applyBatch(req, plan.id);
      assert.deepEqual(result, { updated: 3098, skipped: 2, unchanged: 0 });
      assert.deepEqual(await ops.applyBatch(req, plan.id), result);
      assert.equal(await IncidentEvent.countDocuments({ "data.batchId": plan.id }), 3098);

      const failed = await CoreJob.create({ name: "fixture.failed", status: "failed", dedupeKey: "fixture:test" });
      const running = await CoreJob.create({ name: "fixture.running", status: "running" });
      await queue.archive(req, String(failed._id), true);
      assert.equal((await queue.list({ status: "failed" })).total, 0);
      assert.equal((await queue.list({ archived: true })).total, 1);
      await assert.rejects(queue.retry(failed._id), { statusCode: 409 });
      await assert.rejects(queue.archive(req, String(running._id), true), { statusCode: 409 });
      assert.equal((await CoreJob.findById(failed._id)).dedupeKey, "fixture:test");
      await queue.archive(req, String(failed._id), false);
      assert.equal((await queue.list({ status: "failed" })).total, 1);
      const race = await CoreJob.create({ name: "fixture.race", status: "failed" });
      const outcome = await Promise.allSettled([queue.archive(req, String(race._id), true), queue.retry(race._id)]);
      assert.equal(outcome.filter(item => item.status === "fulfilled").length, 1);
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
