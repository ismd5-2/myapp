const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, required: true },
    host: { type: String, required: true },
    version: String,
    keyFingerprint: String,
    activeId: String,
    status: {
      type: String,
      enum: ["preview", "queued", "running", "completed", "partial", "cancelled"],
      default: "preview"
    },
    counts: mongoose.Schema.Types.Mixed,
    cursor: { scope: { type: Number, default: 0 }, id: String },
    processed: { type: Number, default: 0 },
    changed: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    cancelRequested: { type: Boolean, default: false },
    workerId: String,
    runToken: String,
    leaseUntil: Date,
    error: String,
    expiresAt: Date,
    purgeAt: Date
  },
  { timestamps: true, versionKey: false }
);
schema.index({ host: 1, status: 1, leaseUntil: 1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("KeyRotationRun", schema);
