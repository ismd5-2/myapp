const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: "smtp" },
    fingerprint: { type: String, required: true },
    status: { type: String, default: "unchecked" },
    reason: { type: String, default: null },
    checkedAt: Date,
    startedAt: Date,
    latencyMs: Number,
    lastSuccessAt: Date,
    lastFailureAt: Date,
    consecutiveFailures: { type: Number, default: 0 },
    deliveryWarning: { type: String, default: "" },
    source: String,
    nextCheckAt: Date,
    leaseOwner: String,
    leaseUntil: Date
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("SmtpHealth", schema);
