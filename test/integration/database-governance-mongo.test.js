"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("bson");
const mongoose = require("mongoose");
const doc = require("../../services/databaseDocuments");
const gov = require("../../services/databaseGovernance");
const Approval = require("../../models/DatabaseRestoreApproval");
const Revision = require("../../models/DatabaseDocumentRevision");
const Audit = require("../../models/AuditLog");

const uri = process.env.DB4_TEST_MONGO_URI || "";
test(
  "DB4 isolated MongoDB approvals: separate users, audit transaction, stale guard and single use",
  {
    skip: uri ? false : "requires disposable DB4_TEST_MONGO_URI",
    timeout: 90000
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37049\/db4_ci\?/.test(uri)) throw Error("Refuse non-isolated DB4 Mongo URI");
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    const db = mongoose.connection;
    const col = db.db.collection("db4_records");
    const author = new ObjectId(),
      reviewer = new ObjectId(),
      operator = new ObjectId();
    const context = (user, body = {}) => ({ user: { _id: user, role: "admin" }, body, id: "db4-fixture" });
    const scope = { database: db.db.databaseName, collection: "db4_records" };
    try {
      await db.dropDatabase();
      await Approval.createIndexes();
      const sample = { _id: new ObjectId(), name: "before", token: "HIDDEN_DB4" };
      await col.insertOne(sample);
      const id = JSON.stringify({ $oid: String(sample._id) });
      const before = await doc.one({ ...scope, id }, db);
      const changed = await doc.mutate(
        context(author, {
          ...scope,
          id,
          revision: before.revision,
          set: { name: "after" }
        }),
        "update",
        db
      );
      const snapshot = await Revision.findById(changed.backupId).lean();
      assert.equal(snapshot.before.name, "before");
      const safe = {
        ...scope,
        id,
        revision: changed.revision,
        backupId: changed.backupId,
        reason: "Verified discrepancy in a UI label"
      };

      const auditCount = await Audit.countDocuments({ action: "database.db4_restore_requested" });
      const originalAuditCreate = Audit.create;
      Audit.create = async () => {
        throw Error("audit unavailable");
      };
      try {
        await assert.rejects(gov.requestRestore(context(author, safe), db), /audit unavailable/);
      } finally {
        Audit.create = originalAuditCreate;
      }
      assert.equal(await Approval.countDocuments(), 0, "failed audit must rollback request");
      assert.equal(await Audit.countDocuments({ action: "database.db4_restore_requested" }), auditCount);

      const requested = await gov.requestRestore(context(author, safe), db);
      assert.equal(requested.status, "pending");
      assert.equal(requested.reason, safe.reason);
      assert.equal(requested.result, null);
      assert.ok(!JSON.stringify(requested).includes("HIDDEN_DB4"));
      assert.equal(await Approval.countDocuments(), 1);
      const { items } = await gov.list(scope, db);
      assert.equal(items[0].id, requested.id);
      assert.equal(
        (await gov.auditTrail(scope, db)).items.some(x => x.action === "database.db4_restore_requested"),
        true
      );
      await assert.rejects(
        gov.decide(context(author, { approvalId: requested.id }), "approve", db),
        error => error.statusCode === 403
      );
      const oldAudit = Audit.create;
      Audit.create = async () => {
        throw Error("approval audit unavailable");
      };
      try {
        await assert.rejects(
          gov.decide(context(reviewer, { approvalId: requested.id }), "approve", db),
          /approval audit unavailable/
        );
      } finally {
        Audit.create = oldAudit;
      }
      assert.equal((await Approval.findById(requested.id)).status, "pending", "audit failure rolls approval back");
      const approved = await gov.decide(context(reviewer, { approvalId: requested.id }), "approve", db);
      assert.equal(approved.status, "approved");
      assert.equal(approved.approvedBy, String(reviewer));
      const originalApprovalUpdate = Approval.updateOne;
      Approval.updateOne = function (filter, update, options) {
        if (update.$set?.status === "executed") throw Error("terminal state unavailable");
        return originalApprovalUpdate.call(this, filter, update, options);
      };
      try {
        await assert.rejects(
          gov.execute(context(operator, { approvalId: requested.id }), db),
          /terminal state unavailable/
        );
      } finally {
        Approval.updateOne = originalApprovalUpdate;
      }
      assert.equal((await col.findOne({ _id: sample._id })).name, "after");
      assert.equal((await Approval.findById(requested.id)).status, "approved");
      assert.equal(await Audit.countDocuments({ action: "database.document_restore" }), 0);
      const attempts = await Promise.allSettled([
        gov.execute(context(operator, { approvalId: requested.id }), db),
        gov.execute(context(author, { approvalId: requested.id }), db)
      ]);
      assert.equal(attempts.filter(x => x.status === "fulfilled").length, 1, "CAS permits only one execution");
      assert.equal(attempts.filter(x => x.status === "rejected").length, 1, "parallel execution must not replay");
      const executed = attempts.find(x => x.status === "fulfilled").value;
      assert.equal(executed.status, "executed");
      assert.equal((await col.findOne({ _id: sample._id })).name, "before");
      assert.equal((await col.findOne({ _id: sample._id })).token, "HIDDEN_DB4");
      await assert.rejects(
        gov.execute(context(operator, { approvalId: requested.id }), db),
        error => error.statusCode === 409
      );
      assert.equal((await Approval.findById(requested.id)).status, "executed");

      const secondCurrent = await doc.one({ ...scope, id }, db);
      const changed2 = await doc.mutate(
        context(author, {
          ...scope,
          id,
          revision: secondCurrent.revision,
          set: { name: "updated again" }
        }),
        "update",
        db
      );
      const next = await gov.requestRestore(
        context(author, {
          ...scope,
          id,
          revision: changed2.revision,
          backupId: changed2.backupId,
          reason: "Restore after independent impact review"
        }),
        db
      );
      await gov.decide(context(reviewer, { approvalId: next.id }), "approve", db);
      await col.updateOne({ _id: sample._id }, { $set: { name: "external concurrent write" } });
      await assert.rejects(
        gov.execute(context(operator, { approvalId: next.id }), db),
        error => error.statusCode === 409
      );
      assert.equal((await col.findOne({ _id: sample._id })).name, "external concurrent write");
      assert.equal((await Approval.findById(next.id)).status, "failed");
      const audit = await gov.auditTrail(scope, db);
      assert.ok(audit.items.some(x => x.action === "database.db4_restore_claimed"));
      assert.ok(!JSON.stringify(audit).includes("HIDDEN_DB4"));
    } finally {
      await db.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
