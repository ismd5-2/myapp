const mongoose = require("mongoose");
// Append-only through the wallet service; corrections are new compensating entries.
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    sequence: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    type: { type: String, enum: ["credit", "debit"], required: true },
    source: {
      type: String,
      enum: ["admin_adjustment", "deposit", "order_payment", "order_refund", "affiliate_payment", "affiliate_reversal"],
      default: "admin_adjustment"
    },
    sourceId: { type: mongoose.Schema.Types.ObjectId, default: null },
    currency: { type: String, enum: ["VND"], default: "VND" },
    amount: { type: Number, required: true, min: 1, max: 1_000_000_000_000, validate: Number.isSafeInteger },
    balanceBefore: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    balanceAfter: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    reason: { type: String, required: true, maxlength: 500 },
    idempotencyKey: { type: String, required: true, maxlength: 100, select: false },
    fingerprint: { type: String, required: true, select: false }
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);
schema.index({ actor: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ user: 1, sequence: -1 }, { unique: true });
schema.index({ sourceId: 1 }, { unique: true, partialFilterExpression: { source: "deposit" } });
schema.index(
  { source: 1, sourceId: 1 },
  { unique: true, partialFilterExpression: { source: { $in: ["order_payment", "order_refund"] } } }
);
schema.index(
  { sourceId: 1, source: 1 },
  {
    name: "affiliate_ledger_unique",
    unique: true,
    partialFilterExpression: { source: { $in: ["affiliate_payment", "affiliate_reversal"] } }
  }
);
module.exports = mongoose.model("WalletTransaction", schema);
