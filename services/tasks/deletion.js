"use strict";

const SystemTask = require("../../models/SystemTask");
const TaskEvent = require("../../models/TaskEvent");
const TaskStep = require("../../models/TaskStep");
const Receipt = require("../../models/TaskNotificationReceipt");
const AppError = require("../appError");
const access = require("./access");
const state = require("./stateMachine");

function canErase(row, now) {
  if (row.leaseUntil && new Date(row.leaseUntil) > now) return false;
  if (row.githubRerunWatchUntil && new Date(row.githubRerunWatchUntil) > now) return false;
  return state.isTerminal(row.status, row.isTerminal) || ["unknown", "interrupted", "timed_out"].includes(row.status);
}

async function erase(row, now, session) {
  // Keep only the identity that prevents an adapter or a journal replay
  // from recreating this task. The source engine owns its own records.
  const tombstone = {
    _id: row._id,
    ...(row.sourceNamespace && row.sourceId && { sourceNamespace: row.sourceNamespace, sourceId: row.sourceId }),
    deletedAt: row.deletedAt || now,
    erasedAt: now,
    kind: "deleted-record",
    title: "[deleted]",
    status: "skipped",
    isTerminal: true
  };
  const changed = await SystemTask.collection.replaceOne(
    {
      _id: row._id,
      status: row.status,
      version: row.version ?? null,
      erasedAt: null,
      $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }]
    },
    tombstone,
    { session }
  );
  if (!changed.matchedCount) return false;
  for (const model of [TaskEvent, TaskStep, Receipt]) await model.deleteMany({ taskId: row._id }, { session });
  return true;
}

function remove(req, ids) {
  if (!access.canDelete(req.user)) throw new AppError(403, "errors.forbidden");
  return require("../backgroundWrites").run(writer =>
    require("../audit").transaction(
      req,
      result => ({
        action: "task_center.delete_records",
        resource: "system-task",
        metadata: { ids, deleted: result.deleted, deferred: result.deferred }
      }),
      async ({ session, afterCommit }) => {
        const now = new Date();
        const result = { deleted: 0, deferred: 0, unavailable: 0, results: [] };
        const rows = await SystemTask.find({ _id: { $in: ids }, deletedAt: null })
          .select("+_trash")
          .session(session)
          .lean();
        const visible = new Map(
          rows.filter(row => access.canReadTask(req.user, row)).map(row => [String(row._id), row])
        );
        for (const id of ids) {
          writer.assertLease();
          const row = visible.get(id);
          if (!row) {
            result.unavailable++;
            result.results.push({ id, status: "not_available" });
            continue;
          }
          const erased = canErase(row, now) && (await erase(row, now, session));
          if (!erased) {
            await SystemTask.updateOne({ _id: row._id, deletedAt: null }, { $set: { deletedAt: now } }, { session });
            result.deferred++;
          } else result.deleted++;
          result.results.push({ id, status: erased ? "deleted" : "pending" });
        }
        writer.assertLease();
        if (result.deleted || result.deferred) afterCommit(() => require("../systemTasks").notify());
        return result;
      }
    )
  );
}

async function finalize() {
  const now = new Date();
  const candidates = await SystemTask.find({
    deletedAt: { $type: "date" },
    erasedAt: null,
    $and: [
      { $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] },
      { $or: [{ githubRerunWatchUntil: null }, { githubRerunWatchUntil: { $lte: now } }] },
      {
        $or: [
          { isTerminal: true },
          {
            status: {
              $in: [
                "success",
                "partial_success",
                "failed",
                "cancelled",
                "skipped",
                "rolled_back",
                "unknown",
                "interrupted",
                "timed_out"
              ]
            }
          }
        ]
      }
    ]
  })
    .sort({ deletedAt: 1 })
    .limit(30)
    .select("_id")
    .lean();
  if (!candidates.length) return;
  await require("../backgroundWrites").run(async writer => {
    const session = await SystemTask.startSession();
    try {
      for (const { _id } of candidates) {
        await session.withTransaction(async () => {
          writer.assertLease();
          const row = await SystemTask.findOne({ _id, deletedAt: { $ne: null }, erasedAt: null })
            .session(session)
            .lean();
          const now = new Date();
          if (row && canErase(row, now)) await erase(row, now, session);
        });
      }
    } finally {
      await session.endSession();
    }
  });
}

module.exports = { remove, finalize };
