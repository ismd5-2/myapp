module.exports = {
  id: "20261125_001_unified_task_center",
  description:
    "Additive schema indexes for Unified Task Center v2 projection, events, steps and reconciliation checkpoints.",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up({ db }) {
    // No task records or native resources are deleted, rewritten, or replayed here.
    // Legacy SystemTask fields and endpoint semantics remain intact. Backfill is a
    // separate bounded/dry-run operation; this migration only adds indexes.
    await db.collection("systemtasks").createIndex({ status: 1, updatedAt: -1, _id: -1 });
    await db.collection("systemtasks").createIndex({ category: 1, createdAt: -1, _id: -1 });
    await db.collection("systemtasks").createIndex({ nodeId: 1, status: 1, updatedAt: -1 });
    await db.collection("systemtasks").createIndex({ parentTaskId: 1, createdAt: 1 });
    await db.collection("systemtasks").createIndex({ correlationId: 1, createdAt: 1 });
    await db.collection("systemtasks").createIndex({ archivedAt: 1, finishedAt: 1 });
    await db
      .collection("systemtasks")
      .createIndex(
        { sourceNamespace: 1, sourceId: 1 },
        { unique: true, partialFilterExpression: { sourceId: { $gt: "" } } }
      );
    await db.collection("taskevents").createIndex({ taskId: 1, seq: 1 }, { unique: true });
    await db.collection("taskevents").createIndex({ taskId: 1, occurredAt: 1, _id: 1 });
    await db
      .collection("taskevents")
      .createIndex(
        { sourceNamespace: 1, sourceEventId: 1 },
        { unique: true, partialFilterExpression: { sourceEventId: { $gt: "" } } }
      );
    await db.collection("tasksteps").createIndex({ taskId: 1, stepKey: 1, attempt: 1 }, { unique: true });
    await db.collection("tasksteps").createIndex({ taskId: 1, ordinal: 1 });
    await db.collection("tasknotificationreceipts").createIndex({ dedupeKey: 1 }, { unique: true });
    await db.collection("tasknotificationreceipts").createIndex({ createdAt: -1 });
    await db.collection("taskreconcilecheckpoints").createIndex({ lastAttemptAt: -1 });
  },
  async down() {
    // Preserve additive projection and evidence through rollback.
  }
};
