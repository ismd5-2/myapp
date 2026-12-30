"use strict";

// Only create indexes here. The first catalogue read converts a legacy policy
// atomically, after the application has its encryption keys. Keep the migration
// marker so a release that cannot read the split storage cannot replace it.
module.exports = {
  id: "20261231_001_outbound_catalog",
  description: "Prepare separate outbound profiles, probe scheduling and routing entries.",
  compatibility: "backward-compatible",
  rollbackSafe: false,
  async up({ db }) {
    await db
      .collection("outboundprofiles")
      .createIndexes([
        { key: { enabled: 1, next: 1, _id: 1 } },
        { key: { enabled: 1, vpn: 1, _id: 1 } },
        { key: { enabled: 1, "health.ok": 1 } },
        { key: { enabled: 1, "health.autoDisabled": 1 } },
        { key: { order: 1, _id: 1 } }
      ]);
    await db.collection("outboundroutes").createIndex({ order: 1, _id: 1 });
  }
};
