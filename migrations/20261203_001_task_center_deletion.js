"use strict";

module.exports = {
  id: "20261203_001_task_center_deletion",
  description: "Index pending Task Center record deletions.",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up({ db }) {
    await db
      .collection("systemtasks")
      .createIndex({ erasedAt: 1, deletedAt: 1 }, { partialFilterExpression: { deletedAt: { $type: "date" } } });
  }
};
