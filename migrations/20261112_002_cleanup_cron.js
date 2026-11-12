module.exports = {
  id: "20261112_002_cleanup_cron",
  compatibility: "backward-compatible",
  description: "Add cleanup evidence and Cron run identity indexes; preserve existing policies and schedules.",
  async up({ db }) {
    await db.collection("cronruns").createIndex({ runId: 1 }, { unique: true, sparse: true });
    await db.collection("cronruns").createIndex({ status: 1, startedAt: 1 });
    await db.collection("retentionruns").createIndex({ actor: 1, createdAt: -1 });
    await db.collection("retentionruns").createIndex({ key: 1, status: 1, _id: -1 });
    await db.collection("retentionruns").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("systemtasks").createIndex({ status: 1, finishedAt: 1 });
    await db.collection("webhookdeliveries").createIndex({ status: 1, finishedAt: 1 });
  },
  async down() {
    /* Additive evidence is retained for old runtimes and rollback. */
  }
};
