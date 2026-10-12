const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    amount: { type: Number, required: true, min: 1, max: 1_000_000_000_000, validate: Number.isSafeInteger },
    reference: { type: String, required: true, unique: true },
    note: { type: String, default: "", maxlength: 500 },
    instructions: { type: String, required: true, maxlength: 4000 },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    expiresAt: { type: Date, required: true },
    reviewedAt: { type: Date, default: null },
    reviewer: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewReason: { type: String, default: "", maxlength: 500 },
    transaction: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction", default: null },
    idempotencyKey: { type: String, required: true, select: false },
    fingerprint: { type: String, required: true, select: false }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ user: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ user: 1, _id: -1 });
schema.index({ status: 1, expiresAt: 1, _id: -1 });
module.exports = mongoose.model("WalletDeposit", schema);
