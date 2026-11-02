const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: "fleet" },
    revision: { type: Number, default: 0 },
    sequence: { type: Number, default: 0 },
    state: { type: String, enum: ["unconfigured", "preparing", "active", "blocked"], default: "unconfigured" },
    autoUpdate: { type: Boolean, default: true },
    releaseSource: { type: mongoose.Schema.Types.Mixed, default: null },
    desiredRelease: { type: mongoose.Schema.Types.Mixed, default: null },
    observedRelease: { type: mongoose.Schema.Types.Mixed, default: null },
    profile: { type: mongoose.Schema.Types.Mixed, default: {} },
    profileEncrypted: { type: String, select: false, default: "" },
    leaseOwner: { type: String, default: "" },
    leaseUntil: { type: Date, default: null },
    fence: { type: Number, default: 0 },
    lastWorkerAt: { type: Date, default: null },
    lastReleaseCheckAt: { type: Date, default: null },
    lastError: { type: String, default: "" }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("VpsCluster", schema);
