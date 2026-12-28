const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 100 },
    url: { type: String, required: true, maxlength: 2048 },
    events: { type: [String], default: [] },
    enabled: { type: Boolean, default: true, index: true },
    deliveryGeneration: { type: Number, default: 0 },
    secretEncrypted: { type: String, required: true, select: false },
    automation: { type: mongoose.Schema.Types.Mixed },
    policyId: String,
    failureCount: { type: Number, default: 0 },
    pausedUntil: Date,
    probeKey: String,
    privateUrl: Boolean,
    urlEncrypted: { type: String, select: false },
    inboundEncrypted: { type: String, select: false },
    inboundAction: { type: String, enum: ["off", "notify", "forward"], default: "off" },
    inboundOwner: { type: mongoose.Schema.Types.ObjectId, ref: "User", select: false },
    timeoutSeconds: { type: Number, default: 10 },
    maxAttempts: { type: Number, default: 5 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true, versionKey: false, minimize: false }
);
schema.index({ pausedUntil: 1 }, { sparse: true });
schema.index({ name: 1, _id: 1 });
module.exports = mongoose.model("WebhookEndpoint", schema);
