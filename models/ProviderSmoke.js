const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    provider: { type: String, required: true, index: true, maxlength: 80 },
    status: {
      type: String,
      enum: ["pass", "fail", "not_configured", "inactive"],
      required: true,
      index: true
    },
    source: { type: String, default: "live", maxlength: 80 },
    environment: { type: String, default: "production", maxlength: 40 },
    coreVersion: { type: String, required: true, maxlength: 40 },
    releaseSha: { type: String, default: "", maxlength: 64, index: true },
    durationMs: { type: Number, min: 0, default: 0 },
    details: { type: mongoose.Schema.Types.Mixed, default: {} },
    error: { type: mongoose.Schema.Types.Mixed, default: null },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    startedAt: { type: Date, required: true },
    completedAt: { type: Date, required: true, index: true }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ provider: 1, completedAt: -1 });
schema.index({ coreVersion: 1, releaseSha: 1, completedAt: -1 });

module.exports = mongoose.model("ProviderSmoke", schema);
