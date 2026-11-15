module.exports = {
  id: "20261115_001_management_automation",
  description: "Scoped recovery, durable event deliveries and management automation history.",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up({ db }) {
    await db.collection("managementnodes").createIndex({ nodeId: 1, lastSeenAt: -1 });
    await db.collection("managementnodes").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("automationpolicies").createIndex({ ruleId: 1, targetNode: 1 }, { unique: true });
    await db.collection("automationruns").createIndex({ targetNode: 1, _id: -1 });
    await db.collection("automationruns").createIndex({ updatedAt: -1 });
    await db.collection("coreevents").createIndex({ "jobDeliveries.status": 1, "jobDeliveries.nextAt": 1 });
    await db.collection("corejobs").createIndex({ targetNode: 1, targetInstance: 1, status: 1, runAt: 1 });
  },
  async down() {
    /* Preserve events, receipts and historical recovery rows. */
  }
};
