module.exports = {
  id: "20261005_001_core_platform_foundations",
  description: "Initialize core platform permissions metadata.",

  async up({ db }) {
    await db
      .collection("users")
      .updateMany({ "permissions.roles": { $exists: false } }, { $set: { "permissions.roles": [] } });
  },

  async down() {
    // Keep assigned role metadata intact; rollback only marks this baseline migration as pending again.
  }
};
