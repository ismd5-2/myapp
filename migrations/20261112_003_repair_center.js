module.exports = {
  id: "20261112_003_repair_center",
  description: "Add repair plan and execution history indexes; existing data is unchanged.",
  compatibility: "backward-compatible",
  rollbackSafe: true,
  async up({ db }) {
    await db.collection("repairruns").createIndex({ createdAt: -1, _id: -1 });
    await db.collection("repairruns").createIndex({ status: 1, updatedAt: 1 });
    await db.collection("repairruns").createIndex({ purgeAt: 1 }, { expireAfterSeconds: 0 });
  },
  async down() {
    // Retain evidence through rollback; older runtime ignores the additive collection.
  }
};
