const AppError = require("./appError");
const Run = require("../models/RetentionRun");
const retention = require("./retention");
const locks = require("./operationLock");
const tasks = require("./systemTasks");
const audit = require("./audit");
const realtime = require("./realtime");
const BATCH = 500;
const MAX_BATCHES = 20;
async function remove(Model, filter, assert) {
  let deleted = 0;
  const deadline = Date.now() + 30000;
  for (let i = 0; i < MAX_BATCHES; i++) {
    assert();
    if (Date.now() >= deadline) break;
    const rows = await Model.find(filter).select("_id").limit(BATCH).maxTimeMS(5000).lean();
    if (!rows.length) break;
    assert();
    const result = await Model.deleteMany({ ...filter, _id: { $in: rows.map(row => row._id) } });
    deleted += result.deletedCount || 0;
  }
  return { deleted, remaining: await Model.countDocuments(filter) };
}
async function clean(item, before, assert) {
  assert();
  if (item.kind === "trash") {
    const result = await require("./trash").purge(before, { assert });
    return { ...result, remaining: (await require("./trash").estimate(before)).candidateCount };
  }
  if (item.kind === "files") return require("./backup").removeOlderThan(1, { before, assert, keep: 1 });
  if (item.kind === "analytics") {
    const result = { deleted: {}, remaining: 0 };
    for (const [name, field] of [
      ["Visit", "createdAt"],
      ["Session", "lastActivity"],
      ["Visitor", "lastSeen"]
    ]) {
      const removed = await remove(require("../models/" + name), { [field]: { $lt: before } }, assert);
      result.deleted[name.toLowerCase()] = removed.deleted;
      result.remaining += removed.remaining;
    }
    const records = await remove(
      require("../models/AnalyticsRecord"),
      { kind: { $in: ["gap", "notice", "csv", "node"] }, at: { $lt: before } },
      assert
    );
    result.deleted.records = records.deleted;
    result.remaining += records.remaining;
    require("./analyticsReport").invalidate();
    return result;
  }
  const result = await remove(item.model(), retention.collectionFilter(item, before), assert);
  if (item.key === "emails") {
    assert();
    result.sharedContentDeleted = await require("./emailContent").cleanup(before);
  }
  return result;
}
async function preview(req, key) {
  if (!retention.DEFINITIONS[key]) throw new AppError(404, "errors.not_found");
  return locks.run(
    "retention-preview",
    async () => {
      await require("./config").refresh();
      const days = retention.days(key);
      const before = new Date(Date.now() - days * 86400000);
      const estimate = await retention.estimate(key, before);
      const revision = await retention.revision(key);
      const row = await Run.create({
        key,
        actor: req.user._id,
        days,
        revision,
        before,
        expiresAt: new Date(Date.now() + 300000)
      });
      return { id: String(row._id), key, days, before, expiresAt: row.expiresAt, ...estimate };
    },
    { key: "retention:" + key }
  );
}
async function enqueue(req, key, id) {
  const row = await Run.findOne({ _id: id, key, actor: req.user._id }).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  if (row.status !== "preview") return { id: String(row._id), taskId: row.taskId, status: row.status };
  if (row.expiresAt <= new Date()) throw new AppError(409, "errors.validation");
  await require("./config").refresh();
  if (row.days !== retention.days(key) || row.revision !== (await retention.revision(key)))
    throw new AppError(409, "errors.validation");
  const audited = await audit.record(req, {
    action: "retention.run_requested",
    resource: "retention",
    target: key,
    metadata: { runId: String(row._id), days: row.days, before: row.before }
  });
  if (!audited) throw new AppError(503, "errors.audit_unavailable");
  const claimed = await Run.findOneAndUpdate(
    { _id: row._id, status: "preview", expiresAt: { $gt: new Date() } },
    { $set: { status: "queued" } },
    { returnDocument: "after" }
  );
  if (!claimed) throw new AppError(409, "errors.validation");
  let task;
  try {
    task = await tasks.start({
      kind: "retention",
      title: "Retention cleanup: " + key,
      actor: req.user._id,
      metadata: { key, runId: String(row._id) }
    });
  } catch (error) {
    await Run.updateOne({ _id: row._id }, { $set: { status: "failed", result: { error: "task_start_failed" } } });
    throw error;
  }
  try {
    await Run.updateOne({ _id: row._id }, { $set: { taskId: task.id, status: "running" } });
  } catch (error) {
    await task.fail(error).catch(() => {});
    throw error;
  }
  (async () => {
    try {
      const result = await retention.run(key, {
        recordId: row._id,
        days: row.days,
        revision: row.revision,
        before: row.before,
        assert: task.assertLease
      });
      await Run.updateOne({ _id: row._id }, { $set: { status: result.remaining ? "partial" : "success", result } });
      if (result.remaining) await task.fail(new Error("retention_remaining"));
      else await task.success("completed", { deleted: typeof result.deleted === "number" ? result.deleted : 0 });
    } catch (error) {
      await Run.updateOne(
        { _id: row._id },
        { $set: { status: "failed", result: { error: String(error.message).slice(0, 500) } } }
      ).catch(() => {});
      await task.fail(error).catch(() => {});
    } finally {
      realtime.emitLocalPermission("retention.read", "retention:changed", { key });
    }
  })().catch(() => {});
  return { id: String(row._id), taskId: task.id, status: "running" };
}
async function recoverExpired() {
  const rows = await Run.find({
    status: { $in: ["queued", "running"] },
    updatedAt: { $lt: new Date(Date.now() - 120000) }
  })
    .limit(100)
    .lean();
  for (const row of rows) {
    const task = row.taskId ? await require("../models/SystemTask").findById(row.taskId).lean() : null;
    if (task?.status === "running" && task.leaseUntil > new Date()) continue;
    await Run.updateOne(
      { _id: row._id, status: row.status, updatedAt: row.updatedAt },
      { $set: { status: "failed", result: { error: "interrupted_unknown" } } }
    );
  }
}
module.exports = { clean, remove, preview, enqueue, recoverExpired };
