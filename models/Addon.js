/** Installed addon metadata. Files are immutable; activation changes only the current revision. */
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String },
    manifest: { type: mongoose.Schema.Types.Mixed, required: true },
    digest: { type: String, required: true },
    commerceRevision: { type: Number, default: 0 },
    enabled: { type: Boolean, default: false },
    homepage: { type: Boolean, default: false },
    access: { type: String, enum: ["user", "moderator", "admin"], default: null },
    settings: { type: mongoose.Schema.Types.Mixed, default: {} },
    presentation: { type: mongoose.Schema.Types.Mixed, default: {} },
    history: { type: [mongoose.Schema.Types.Mixed], default: [] },
    trust: { type: mongoose.Schema.Types.Mixed, default: {} },
    health: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({
        status: "unknown",
        consecutiveFailures: 0,
        failureCount: 0,
        windowStartedAt: null,
        lastSuccessAt: null,
        lastFailureAt: null,
        quarantinedAt: null,
        lastReason: ""
      })
    },
    installedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    lastError: { type: String, default: "" },
    lastBackup: { type: String, default: "" },
    lastBackupArchive: { type: String, default: "" }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("Addon", schema);
