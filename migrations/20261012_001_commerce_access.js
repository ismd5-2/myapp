module.exports = {
  id: "20261012_001_commerce_access",
  description:
    "Index paid addon policies and entitlements; record the minimum source capability needed to enforce purchased access.",
  async up({ db }) {
    await db.collection("commerceaddonpolicies").createIndex({ required: 1, product: 1 });
    await db.collection("commerceentitlements").createIndex({ user: 1, addon: 1, status: 1 });
  },
  async down() {
    // Preserve purchases/policies and their enforcement floor. Use forward recovery.
  }
};
