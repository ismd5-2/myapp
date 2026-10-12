module.exports = {
  id: "20261012_002_affiliate_access",
  compatibility: "backward-compatible",
  rollbackSafe: false,
  description: "Index affiliate commissions and record the minimum source required for refund clawback enforcement.",
  async up({ db }) {
    await db.collection("affiliatecommissions").createIndex({ order: 1 }, { unique: true });
    await db.collection("affiliatereferrals").createIndex({ buyer: 1 }, { unique: true });
  },
  async down() {
    /* Preserve accounting and the enforcement floor. Recover forward. */
  }
};
