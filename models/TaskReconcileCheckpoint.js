const mongoose = require("mongoose");
const taskReconcileCheckpointSchema = new mongoose.Schema(
  {
    _id: { type: String },
    activeCursor: { type: String, default: "" },
    recentCursor: { type: String, default: "" },
    activeScanError: { type: String, default: "", maxlength: 120 },
    recentScanError: { type: String, default: "", maxlength: 120 },
    activeStartedAt: { type: Date, default: null },
    recentStartedAt: { type: Date, default: null },
    activeCompletedAt: { type: Date, default: null },
    recentCompletedAt: { type: Date, default: null },
    recordsRejected: { type: Number, default: 0 },
    lastAttemptAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastErrorCode: { type: String, default: "", maxlength: 120 },
    consecutiveFailures: { type: Number, default: 0 },
    recordsSeen: { type: Number, default: 0 },
    recordsApplied: { type: Number, default: 0 },
    availability: { type: String, enum: ["unknown", "available", "degraded", "unavailable"], default: "unknown" }
  },
  { timestamps: true, versionKey: false }
);
taskReconcileCheckpointSchema.index({ lastAttemptAt: -1 });
module.exports = mongoose.model("TaskReconcileCheckpoint", taskReconcileCheckpointSchema);
