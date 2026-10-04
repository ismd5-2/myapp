const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    to: { type: String, required: true },
    subject: String,
    kind: String,
    payload: { type: String, required: true, select: false },
    status: {
      type: String,
      enum: ["pending", "running", "sent", "failed", "cancelled", "expired"],
      default: "pending"
    },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    leaseOwner: String,
    leaseUntil: Date,
    lastError: String,
    sentAt: Date,
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ status: 1, nextAttemptAt: 1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("EmailOutbox", schema);
