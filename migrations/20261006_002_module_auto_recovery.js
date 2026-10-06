module.exports = {
  id: "20261006_002_module_auto_recovery",
  description: "Add persistent state indexes for guarded module auto-recovery.",

  async up({ db }) {
    const states = db.collection("modulerecoverystates");
    await Promise.all([
      states.createIndex({ state: 1, updatedAt: -1 }, { name: "state_1_updatedAt_-1" }),
      states.createIndex({ cooldownUntil: 1 }, { name: "cooldownUntil_1" }),
      states.createIndex({ circuitOpenUntil: 1 }, { name: "circuitOpenUntil_1" }),
      states.createIndex({ leaseUntil: 1 }, { name: "leaseUntil_1" })
    ]);
  },

  async down({ db }) {
    const states = db.collection("modulerecoverystates");
    for (const name of ["state_1_updatedAt_-1", "cooldownUntil_1", "circuitOpenUntil_1", "leaseUntil_1"]) {
      await states.dropIndex(name).catch(() => {});
    }
  }
};
