module.exports = {
  id: "20261112_001_incident_center",
  description: "Add incident episode history, attempt and retention indexes without rewriting existing incidents.",
  async up({ db }) {
    await db.collection("incidentevents").createIndex({ incident: 1, createdAt: -1, _id: -1 });
    await db.collection("incidentevents").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await db.collection("incidentattempts").createIndex({ incident: 1, createdAt: -1 });
    await db.collection("incidentattempts").createIndex({ status: 1, lastHeartbeatAt: 1 });
    await db.collection("incidentattempts").createIndex({ runbook: 1, startedAt: -1 });
    await db.collection("incidentattempts").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
    for (const key of ["module", "host", "code"]) await db.collection("incidents").createIndex({ [key]: 1 });
  },
  async down() {
    /* Additive evidence survives rollback; old runtime ignores these collections. */
  }
};
