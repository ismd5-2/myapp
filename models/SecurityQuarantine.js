const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    ip: { type: String, required: true, unique: true, index: true, trim: true, maxlength: 80 },
    reason: { type: String, default: "", maxlength: 500 },
    score: { type: Number, default: 0, min: 0, max: 200 },
    source: { type: String, enum: ["automatic", "manual"], default: "automatic", index: true },
    mode: { type: String, enum: ["local", "managed_challenge", "block"], default: "local" },
    country: { type: String, default: "", maxlength: 8 },
    revision: { type: Number, default: 0, min: 0 },
    desiredMode: { type: String, enum: ["local", "managed_challenge", "block"], default: "local" },
    cloudflareZoneId: { type: String, default: "", maxlength: 32 },
    edgeOperationId: { type: String, default: "", maxlength: 36 },
    edgePending: { type: Boolean, default: false },
    edgeRetryAt: { type: Date, default: null },
    edgeEscalationMinutes: { type: Number, default: 0, min: 0, max: 1440 },
    edgeExpiresAt: { type: Date, default: null, index: { sparse: true } },
    edgeError: { type: String, default: "", maxlength: 120 },
    cloudflareRuleId: { type: String, default: "", maxlength: 80 },
    expiresAt: { type: Date, required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("SecurityQuarantine", schema);
