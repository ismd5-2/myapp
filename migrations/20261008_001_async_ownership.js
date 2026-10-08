module.exports = {
  id: "20261008_001_async_ownership",
  description: "Index expired owned jobs and background tasks without resetting live workers.",
  async up({ db }) {
    for (const name of ["corejobs", "systemtasks"])
      await db.collection(name).createIndex({ status: 1, leaseUntil: 1 });
  },
  async down() {
    // Keep additive indexes and ownership data; source rollback does not undo running work.
  }
};
