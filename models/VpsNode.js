const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    enrollmentKey: { type: String, required: true, unique: true, select: false },
    intent: { type: mongoose.Schema.Types.Mixed, default: null, select: false },
    label: { type: String, required: true, maxlength: 120 },
    environment: { type: String, enum: ["production", "staging", "test"], default: "production" },
    role: { type: String, enum: ["app", "worker"], default: "app" },
    address: { type: String, required: true },
    port: { type: Number, min: 1, max: 65535, default: 22 },
    username: { type: String, required: true },
    fingerprint: { type: String, required: true },
    activeRegistration: { type: Boolean, default: true },
    revision: { type: Number, default: 1 },
    machineId: { type: String, default: "" },
    hostReference: { type: mongoose.Schema.Types.ObjectId, ref: "AdminOperationHost", default: null },
    connectionEncrypted: { type: String, select: false, required: true },
    desiredEncrypted: { type: String, select: false, default: "" },
    bootstrapExpiresAt: { type: Date, default: null },
    publicKey: { type: String, required: true },
    state: {
      type: String,
      enum: [
        "registered",
        "provisioning",
        "active",
        "draining",
        "rebuilding",
        "blocked",
        "failed",
        "cleanup_pending",
        "removed"
      ],
      default: "registered"
    },
    maintenance: { type: Boolean, default: false },
    desiredRelease: { type: mongoose.Schema.Types.Mixed, default: null },
    dockerView: { type: mongoose.Schema.Types.Mixed, select: false, default: null },
    observed: { type: mongoose.Schema.Types.Mixed, default: {} },
    lastSeenAt: { type: Date, default: null },
    lastError: { type: String, default: "" },
    removedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ address: 1, port: 1 }, { unique: true, partialFilterExpression: { activeRegistration: true } });
schema.index(
  { machineId: 1 },
  { unique: true, partialFilterExpression: { activeRegistration: true, machineId: { $gt: "" } } }
);
schema.index({ state: 1, _id: 1 });
module.exports = mongoose.model("VpsNode", schema);
