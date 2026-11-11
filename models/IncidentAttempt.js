const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    incident: { type: mongoose.Schema.Types.ObjectId, ref: "Incident", required: true, index: true },
    episode: { type: Number, default: 1 },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    runbook: { type: String, required: true, maxlength: 80 },
    automatic: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["preview", "running", "observing", "succeeded", "failed", "blocked", "unknown"],
      default: "preview",
      index: true
    },
    plan: { type: mongoose.Schema.Types.Mixed, default: {} },
    before: { type: mongoose.Schema.Types.Mixed, default: {} },
    after: { type: mongoose.Schema.Types.Mixed, default: {} },
    error: { type: String, default: "", maxlength: 1000 },
    task: { type: String, default: "" },
    lastHeartbeatAt: { type: Date, default: Date.now },
    startedAt: Date,
    finishedAt: Date,
    purgeAt: { type: Date, default: () => new Date(Date.now() + 90 * 86400000), expires: 0 },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ incident: 1, createdAt: -1 });
module.exports = mongoose.model("IncidentAttempt", schema);
