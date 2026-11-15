const mongoose = require("mongoose");

const moduleRecoveryStateSchema = new mongoose.Schema(
  {
    _id: { type: String, maxlength: 120 },
    incidentId: { type: String, default: "" },
    moduleId: { type: String, default: "", maxlength: 120 },
    nodeId: { type: String, default: "", maxlength: 160 },
    instanceId: { type: String, default: "", maxlength: 120 },
    runToken: { type: String, default: "", maxlength: 120 },
    reason: { type: String, default: "", maxlength: 180 },
    state: {
      type: String,
      enum: ["healthy", "observing", "blocked", "cooldown", "recovering", "circuit_open"],
      default: "healthy",
      index: true
    },
    consecutiveFailures: { type: Number, min: 0, default: 0 },
    lastObservedAt: { type: Date, default: null },
    failuresInWindow: { type: Number, min: 0, default: 0 },
    windowStartedAt: { type: Date, default: null },
    cooldownUntil: { type: Date, default: null, index: true },
    circuitOpenUntil: { type: Date, default: null, index: true },
    leaseOwner: { type: String, default: "", maxlength: 120 },
    leaseUntil: { type: Date, default: null, index: true },
    lastTool: { type: String, default: "", maxlength: 120 },
    lastAttemptAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastFailureAt: { type: Date, default: null },
    lastError: { type: String, default: "", maxlength: 500 }
  },
  { timestamps: true, versionKey: false }
);

moduleRecoveryStateSchema.index({ state: 1, updatedAt: -1 });

module.exports = mongoose.model("ModuleRecoveryState", moduleRecoveryStateSchema);
