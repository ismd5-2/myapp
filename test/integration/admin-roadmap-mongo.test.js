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
const User = require("../../models/User");
const PermissionRole = require("../../models/PermissionRole");
const AuditLog = require("../../models/AuditLog");
const permissions = require("../../services/permissionEngine");
const assignments = require("../../services/incidentAssignment");
const uri = process.env.ADMIN_ROADMAP_MONGO_URI || "";

test(
  "Admin workspace groups, previews 3,100 statuses, resumes receipts and removes only failed jobs",
  {
    timeout: 90000,
    skip: uri !== "mongodb://127.0.0.1:37317/app_ci_admin_roadmap"
  },
  async t => {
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
      const key = proposals.groups[0].key;
      const muted = await ops.muteGroup(req, key, { minutes: 15, reason: "fixture maintenance", revision: 0 });
      assert.equal(muted.revision, 1);
      assert.equal(await ops.alertMuted(payload(11)), true);
      const alertConfig = require("../../services/config");
      const originalGet = alertConfig.get;
      t.mock.method(alertConfig, "get", (key, ...args) =>
        key === "system_alert_enabled"
          ? true
          : key === "system_alert_recipient"
            ? "alerts@example.invalid"
            : originalGet(key, ...args)
      );
      t.mock.method(require("../../services/email"), "smtpSettings", () => ({ host: "smtp.invalid" }));
      const deliveries = [];
      t.mock.method(require("../../services/emailTemplates"), "send", async (...args) => {
        deliveries.push(args);
      });
      const alerts = require("../../services/systemAlerts");
      await alerts.notify(payload(11));
      assert.equal(deliveries.length, 0);

      assert.equal(await ops.alertMuted({ ...payload(11), host: "another-host" }), false);
      assert.equal(await ops.alertMuted(payload(11), new Date(Date.now() + 16 * 60000)), false);
      assert.equal(await IncidentEvent.countDocuments({ incident: third._id }), 1);
      await assert.rejects(ops.muteGroup(req, key, { minutes: 0, reason: "", revision: 0 }), { statusCode: 409 });
      const group = (await incidents.list({ view: "groups", host: "workspace-fixture" })).items[0];
      assert.equal(group.mute.reason, "fixture maintenance");
      await ops.muteGroup(req, key, { minutes: 0, reason: "", revision: 1 });
      assert.equal(await ops.alertMuted(payload(11)), false);
      await alerts.notify(payload(11));
      assert.equal(deliveries.length, 1);
      assert.equal(deliveries[0][1], "alerts@example.invalid");
      t.mock.restoreAll();

      await ops.split(req, proposals.groups[0].key);
      assert.equal((await incidents.list({ view: "groups", host: "workspace-fixture" })).total, 3);
      assert.equal(await IncidentEvent.countDocuments({ incident: { $in: [first._id, second._id, third._id] } }), 3);

      const staff = (username, grants, extra = {}) =>
        User.create({
          username,
          name: username,
          email: username + "@example.invalid",
          passwordHash: "unused",
          permissions: { admin: grants },
          ...extra
        });
      await PermissionRole.create({ key: "incident-operator", name: "Incident operator", grants: ["incidents.write"] });
      await permissions.reload();
      const [worker, delegated, reader, blocked] = await Promise.all([
        staff("triage-direct", ["incidents.write"]),
        staff("triage-delegated", [], { permissions: { roles: ["incident-operator"] } }),
        staff("triage-reader", ["incidents.read"]),
        staff("triage-blocked", ["incidents.write"], { status: "disabled" })
      ]);
      const candidates = await assignments.candidates(req, "triage-");
      assert.deepEqual(candidates.items.map(row => row.username).sort(), [worker.username, delegated.username].sort());
      assert(candidates.items.every(row => !("email" in row) && !("permissions" in row)));
      assert.deepEqual((await assignments.candidates(req, "triage-.*")).items, []);
      await assert.rejects(assignments.candidates({ user: reader }), { statusCode: 403 });
      const views = require("../../services/adminWorkspace");
      const view = await views.save({ user: worker }, { incidentFilters: { assignment: "mine", q: "database" } });
      assert.equal(view.incidentFilters.q, "database");
      assert.equal((await views.get({ user: delegated })).incidentFilters.q, undefined);
      await assert.rejects(views.save({ user: worker }, { preset: "commerce" }), { statusCode: 400 });
      assert.deepEqual(permissions.explain(delegated).find(row => row.grant === "incidents.read").roles, [
        { key: "incident-operator", grants: ["incidents.write"] }
      ]);
      const review = require("../../services/adminReview");
      const forecast = await review.previewPermissions(req, String(worker._id), {
        role: "user",
        grants: ["incidents.read"]
      });
      assert.deepEqual(forecast.removed, ["incidents.write"]);
      assert.deepEqual(forecast.added, []);
      const related = await review.userSummary(
        { user: { _id: req.user._id, role: "user", permissions: { admin: ["users.read"] } } },
        String(worker._id)
      );
      assert.deepEqual(related.sections, {});

      const incidentId = String(first._id);
      await Incident.collection.updateOne({ _id: first._id }, { $unset: { assignmentRevision: 1 } });
      const dueAt = new Date(Date.now() - 60_000).toISOString();
      const input = { assignee: String(worker._id), dueAt, revision: 0 };
      await assert.rejects(assignments.save({ user: reader }, incidentId, input), { statusCode: 403 });
      await assert.rejects(assignments.save(req, incidentId, { ...input, assignee: String(blocked._id) }), {
        statusCode: 400
      });
      await assert.rejects(assignments.save(req, incidentId, { ...input, dueAt: "2026-02-30T09:00:00.000Z" }), {
        statusCode: 400
      });
      const update = await assignments.save(req, incidentId, input);
      assert.equal(update.revision, 1);
      assert.equal(update.dueAt.toISOString(), dueAt);
      assert.equal((await incidents.list({ assignment: "mine", view: "groups" }, worker._id)).total, 1);
      assert.equal((await incidents.list({ assignment: "mine" }, delegated._id)).total, 0);
      assert.equal((await incidents.list({ assignment: "overdue" })).total, 1);
      assert.equal((await incidents.list({ assignment: "unassigned" })).total, 2);
      const scopedPreview = await ops.previewBatch(
        { user: worker },
        { all: true, filters: { assignment: "mine" }, status: "resolved" }
      );
      assert.equal(scopedPreview.total, 1);
      const competing = await Promise.allSettled([
        assignments.save(req, incidentId, { assignee: String(delegated._id), dueAt: null, revision: 1 }),
        assignments.save(req, incidentId, { assignee: null, dueAt: null, revision: 1 })
      ]);
      assert.equal(competing.filter(result => result.status === "fulfilled").length, 1);
      assert.equal(competing.find(result => result.status === "rejected").reason.statusCode, 409);
      assert.equal(await IncidentEvent.countDocuments({ incident: first._id, type: "assignment" }), 2);
      assert.equal(await AuditLog.countDocuments({ target: incidentId, action: "incident.assignment" }), 2);
      const final = await assignments.save(req, incidentId, { assignee: null, dueAt, revision: 2 });
      assert.equal(final.assignee, null);
      await incidents.setStatus(first._id, "resolved", req.user._id);
      assert.equal((await incidents.list({ assignment: "overdue" })).total, 0);
      assert.equal((await Incident.findById(first._id)).dueAt.toISOString(), dueAt);
      await incidents.capture(payload(10));
      const recurred = await Incident.findById(first._id);
      assert.equal(recurred.episode, 2);
      assert.equal(recurred.status, "open");
      assert(recurred.reopenedAt instanceof Date);
      assert.equal(await IncidentEvent.countDocuments({ incident: first._id, type: "recurrence" }), 1);

      const Policy = require("../../models/AutomationPolicy");
      const Node = require("../../models/ManagementNode");
      const rules = require("../../services/automationRules");
      const targetNode = "isolated-test-node";
      await Node.create({ _id: "fixture-instance", nodeId: targetNode });
      const policy = await rules.save(req, {
        targetNode,
        ruleId: "redis_unavailable",
        enabled: true,
        paused: false,
        intervalMinutes: 60,
        revision: 0
      });
      const pause = {
        targetNode,
        ruleId: policy.ruleId,
        enabled: true,
        paused: true,
        intervalMinutes: 60,
        revision: 1
      };
      await assert.rejects(rules.save(req, pause), { statusCode: 409 });
      const scope = await rules.previewScope(req, pause);
      assert.equal(scope.proposed.paused, true);
      await assert.rejects(rules.save(outsider, { ...pause, reason: "isolated", scopeReceipt: scope.receipt }), {
        statusCode: 409
      });
      await rules.save(req, { ...pause, reason: "isolated", scopeReceipt: scope.receipt });
      assert.equal((await Policy.findById(policy._id)).paused, true);
      assert.equal(
        (await AuditLog.findOne({ action: "automation.policy", "metadata.paused": true })).metadata.reason,
        "isolated"
      );

      const Order = require("../../models/CommerceOrder"),
        Ledger = require("../../models/WalletTransaction"),
        Entitlement = require("../../models/CommerceEntitlement");
      const orderId = new mongoose.Types.ObjectId(),
        productId = new mongoose.Types.ObjectId();
      const amount = 12000;
      const debit = await Ledger.create({
        user: worker._id,
        actor: req.user._id,
        source: "order_payment",
        type: "debit",
        sourceId: orderId,
        sequence: 1,
        amount,
        balanceBefore: amount,
        balanceAfter: 0,
        reason: "fixture",
        idempotencyKey: "test-ledger",
        fingerprint: "fixture"
      });
      await Order.create({
        _id: orderId,
        user: worker._id,
        reference: "FIXTURE-ORDER",
        total: amount,
        status: "fulfilled",
        items: [{ productId, sku: "fixture", kind: "digital", quantity: 1 }],
        payment: debit._id,
        idempotencyKey: "test-order",
        fingerprint: "fixture"
      });
      await Entitlement.create({
        user: worker._id,
        order: orderId,
        product: productId,
        sku: "fixture",
        kind: "digital",
        units: 1
      });
      assert.deepEqual((await review.reconcile(req, {})).items[0].issues, []);
      await Entitlement.updateOne({ order: orderId }, { $set: { units: 2 } });
      assert.deepEqual((await review.reconcile(req, {})).items[0].issues, ["entitlements"]);
      await assert.rejects(
        review.reconcile({ user: { ...worker.toObject(), permissions: { admin: ["commerce.read"] } } }, {}),
        { statusCode: 403 }
      );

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
