const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    ruleId: String,
    rule: mongoose.Schema.Types.Mixed,
    eventId: String,
    jobId: String,
    targetNode: String,
    targetInstance: String,
    incidentId: String,
    status: { type: String, enum: ["running", "succeeded", "failed", "blocked", "unknown"], default: "running" },
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed,
    result: mongoose.Schema.Types.Mixed,
    error: String,
    finishedAt: Date
  },
  { timestamps: true, versionKey: false }
);
schema.index({ targetNode: 1, _id: -1 });
schema.index({ updatedAt: -1 });
module.exports = mongoose.model("AutomationRun", schema);
