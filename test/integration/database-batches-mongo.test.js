"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { serialize, Long, Double, Decimal128, ObjectId } = require("bson");
const jobs = require("../../services/databaseJobs");
const batch = require("../../services/databaseBatches");
const documents = require("../../services/databaseDocuments");
const Revision = require("../../models/DatabaseDocumentRevision");
const Audit = require("../../models/AuditLog");
const User = require("../../models/User");
const Job = require("../../models/DatabaseJob");
const CoreJob = require("../../models/CoreJob");
const Task = require("../../models/SystemTask");
const { setup, jobOptions, drain, crashAfterFirst } = require("../helpers/database-jobs");
const grants = [
  "database.read",
  "database.documents.read",
  "database.write",
  "database.governance.request",
  "database.governance.execute"
];
const options = { promoteValues: false };
const command = (who, job, action) => jobs.command(who, { id: job.id, digest: job.digest }, action);
const select = doc => {
  const { id, revision } = documents.row(doc);
  return { id, revision };
};
test(
  "DB9 commits 100 frozen IDs once across a worker crash, then reverses only matching BSON revisions",
  jobOptions,
  async t => {
    const { account, col, scope } = await setup(t, "batches", [Revision]);
    const author = await account("db9_author", grants);
    const reviewer = await account("db9_reviewer", [
      "database.read",
      "database.documents.read",
      "database.governance.approve"
    ]);
    const other = await account("db9_other", grants);
    const rows = Array.from({ length: 100 }, (_, i) => ({
      _id: i,
      tag: "old " + i,
      serial: Long.fromNumber(i),
      cost: new Double(i),
      amount: Decimal128.fromString(i + ".00"),
      token: "private-token"
    }));
    await col.insertMany(rows);
    const raw = async () => (await col.find({}, options).sort({ _id: 1 }).toArray()).map(row => serialize(row));
    const original = await raw();
    const items = (await col.find({}, options).sort({ _id: 1 }).toArray()).map(select);
    const payload = { ...scope, items, op: "rename", field: "tag", to: "label" };
    await assert.rejects(batch.preview(author, { ...payload, field: "token" }), { statusCode: 400 });
    await assert.rejects(batch.preview(author, { ...payload, items: [items[0], items[0]] }), { statusCode: 400 });
    const job = await batch.preview(author, payload);
    assert.equal(job.status, "pending");
    assert.equal(job.eligible, 100);
    assert.equal(job.rows[2].before.tag, '"old 2"');
    assert.equal(job.rows[2].after.label, '"old 2"');
    assert.doesNotMatch(JSON.stringify(job), /private-token/);
    await assert.rejects(command(author, job, "approve"), { statusCode: 403 });
    await assert.rejects(jobs.detail(other, job), { statusCode: 403 });
    await assert.rejects(command(reviewer, { ...job, digest: "wrong" }, "approve"), { statusCode: 409 });
    await assert.rejects(command(author, job, "execute"), { statusCode: 403 });
    assert.equal((await jobs.list(reviewer, { ...scope, kind: batch.KIND })).items.length, 1);
    await command(reviewer, job, "approve");
    await col.updateOne({ _id: 41 }, { $set: { tag: "concurrent" } });
    await command(author, job, "execute");
    await assert.rejects(command(author, job, "execute"), { statusCode: 409 });
    const partial = await crashAfterFirst(job);
    assert.equal(partial.processed, batch.CHUNK);
    await assert.rejects(
      jobs.run(
        { id: job.id },
        {
          id: String(partial.queueId),
          runToken: partial.workerToken,
          assertLease() {},
          signal: new AbortController().signal
        }
      ),
      { statusCode: 409 }
    );
    assert.equal((await jobs.get(job.id)).status, "running");
    assert.equal(await col.countDocuments({ label: { $exists: true } }), batch.CHUNK);
    const done = await drain(job, "partial");
    assert.equal(done.applied, 99);
    assert.equal(done.skipped, 1);
    const task = await Task.findById(done.taskId).lean();
    assert.equal(task.status, "partial_success");
    assert.equal(task.metadata.applied, 99);
    assert.equal(task.metadata.skipped, 1);
    assert.equal(task.metadata.remaining, 0);
    assert.equal(done.results[41].state, "conflict");
    assert.equal(await Revision.countDocuments({ batchId: job.id }), 99);
    assert.equal(await Audit.countDocuments({ action: "database.document_batch", "metadata.jobId": job.id }), 99);
    assert.equal((await CoreJob.findById(done.queueId)).attempts, 2);
    assert.equal((await col.findOne({ _id: 41 })).tag, "concurrent");
    assert.equal(new Set(done.results.map(row => row.id)).size, 100);
    const undo = await batch.preview(author, { ...scope, op: "rollback", sourceId: job.id });
    assert.equal(undo.total, 99);
    await command(reviewer, undo, "approve");
    await command(author, undo, "execute");
    assert.equal((await drain(undo, "completed")).applied, 99);
    const restored = await raw();
    for (let i = 0; i < 100; i++) if (i !== 41) assert.deepEqual(restored[i], original[i]);
    assert.equal((await col.findOne({ _id: 41 })).tag, "concurrent");
    assert.doesNotMatch(JSON.stringify(await Audit.find({}).lean()), /private-token/);
  }
);
test(
  "DB9 two-snapshot diff, selected fields, revoked authority, audit failure, pause, cancellation and expired rollback",
  jobOptions,
  async t => {
    const { account, col, scope } = await setup(t, "revisions", [Revision]);
    const user = await account("batch_author", grants);
    const reviewer = await account("batch_reviewer");
    const record = { _id: new ObjectId(), amount: Long.fromNumber(1), x: "a", y: "b", secret: "never" };
    await col.insertOne(record);
    const selected = async () => select(await col.findOne({}, options));
    const item = await selected();
    const change = async set => documents.mutate({ user, body: { ...scope, ...(await selected()), set } }, "update");
    const one = await change({ amount: 5, x: "initial" });
    const two = await change({ amount: 9, y: "keep" });
    const diff = await batch.diff(user, { ...scope, id: item.id, left: one.backupId, right: two.backupId });
    assert.deepEqual(
      diff.fields.map(f => f.name),
      ["amount", "x"]
    );
    assert.doesNotMatch(JSON.stringify(diff), /never/);
    const job = await batch.preview(user, {
      ...scope,
      op: "restore",
      fields: ["amount"],
      items: [{ ...(await selected()), backupId: one.backupId }]
    });
    await command(reviewer, job, "approve");
    await command(user, job, "execute");
    await User.updateOne({ _id: reviewer._id }, { $set: { active: false } });
    await drain(job, "failed");
    const denied = await jobs.detail(user, job);
    assert.equal(denied.rows[0].state, "forbidden");
    assert.equal((await col.findOne({})).amount, 9);
    await User.updateOne({ _id: reviewer._id }, { $set: { active: true } });
    const original = Audit.create;
    const mock = t.mock.method(Audit, "create", function (data, ...args) {
      if (data[0]?.action === "database.document_batch") throw Error("fixture journal unavailable");
      return original.call(this, data, ...args);
    });
    await command(user, job, "resume");
    assert.equal((await drain(job, "failed")).processed, 0);
    assert.equal(await Revision.countDocuments({ batchId: job.id }), 0);
    assert.equal((await col.findOne({})).amount, 9);
    mock.mock.restore();
    await command(user, job, "resume");
    await command(user, job, "pause");
    assert.equal((await jobs.detail(user, job)).status, "paused");
    await command(user, job, "resume");
    const done = await drain(job, "completed");
    const current = await col.findOne({}, options);
    assert.ok(current.amount instanceof Long);
    assert.equal(current.amount.toString(), "1");
    assert.equal(current.y, "keep");
    assert.equal(current.x, "initial");
    await Revision.updateOne({ _id: done.results[0].backupId }, { $set: { expiresAt: new Date(0) } });
    const undo = await batch.preview(user, { ...scope, op: "rollback", sourceId: job.id });
    assert.equal(undo.rows[0].state, "expired");
    await command(user, undo, "cancel");
    const add = await batch.preview(user, {
      ...scope,
      op: "add",
      field: "newField",
      value: 1,
      items: [await selected()]
    });
    await command(user, add, "execute");
    await command(user, add, "cancel");
    await drain(add, "cancelled");
    assert.equal((await col.findOne({})).newField, undefined);
    const update = await batch.preview(user, {
      ...scope,
      op: "set",
      field: "x",
      value: "replaced",
      items: [await selected()]
    });
    await Job.updateOne({ _id: update.id }, { $set: { "payload.change.field": "y" } });
    await assert.rejects(command(user, update, "execute"), { statusCode: 409 });
    await assert.rejects(documents.list({ database: scope.database, collection: "databasejobs" }), { statusCode: 403 });
  }
);
