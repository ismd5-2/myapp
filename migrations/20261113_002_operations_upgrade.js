module.exports = {
  id: "20261113_002_operations_upgrade",
  description: "Operational history, request lookup, repair dispatch and bounded retention.",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up({ db }) {
    await db.collection("auditlogs").createIndex({ requestId: 1, _id: -1 });
    await db.collection("systemtasks").createIndex({ requestId: 1, _id: -1 });
    await db.collection("corejobs").createIndex({ requestId: 1, _id: -1 });
    await db.collection("repairdispatches").createIndex({ target: 1, status: 1, _id: 1 });
    await db.collection("repairdispatches").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("smtphealthsamples").createIndex({ checkedAt: -1, _id: -1 });
    await db.collection("smtphealthsamples").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("configplans").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("configchanges").createIndex({ createdAt: -1, _id: -1 });
    await db.collection("keyrotationruns").createIndex({ host: 1, status: 1, leaseUntil: 1 });
    await db.collection("keyrotationruns").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
  },
  async down() {
    /* Retain operational history through rollback. */
  }
};
