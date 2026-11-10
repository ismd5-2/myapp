const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    profile: { type: String, required: true },
    day: { type: String, required: true },
    requests: { type: Number, default: 0 },
    failures: { type: Number, default: 0 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    chargedTokens: { type: Number, default: 0 },
    reservedTokens: { type: Number, default: 0 },
    durationMs: { type: Number, default: 0 },
    estimatedUsd: { type: Number, default: 0 },
    pricedRequests: { type: Number, default: 0 },
    unknownUsage: { type: Number, default: 0 },
    leases: { type: mongoose.Schema.Types.Mixed, default: {} },
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
  },
  { versionKey: false }
);
module.exports = mongoose.model("AdminAssistantUsage", schema);
