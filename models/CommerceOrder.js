const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    affiliateRevision: { type: Number, default: 0 },
    reference: { type: String, required: true, unique: true },
    total: { type: Number, required: true },
    currency: { type: String, default: "VND" },
    status: { type: String, enum: ["fulfilled", "refunded"], required: true },
    items: { type: [mongoose.Schema.Types.Mixed], required: true },
    paymentSource: { type: String, enum: ["wallet", "telegram_stars"], default: "wallet" },
    starPaymentRef: {
      type: String,
      required: function () {
        return this.paymentSource === "telegram_stars";
      }
    },
    payment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WalletTransaction",
      required: function () {
        return this.paymentSource !== "telegram_stars";
      }
    },
    refund: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction", default: null },
    refundReason: { type: String, default: "", maxlength: 500 },
    refundedAt: { type: Date, default: null },
    idempotencyKey: { type: String, required: true, select: false },
    fingerprint: { type: String, required: true, select: false }
  },
  { timestamps: true, versionKey: false }
);
schema.pre("validate", function () {
  const stars = this.paymentSource === "telegram_stars";
  if (stars ? this.currency !== "XTR" || this.payment || this.refund : this.currency !== "VND" || this.starPaymentRef)
    this.invalidate("paymentSource", "Invalid payment source");
});
schema.index({ starPaymentRef: 1 }, { unique: true, sparse: true });
schema.index({ user: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ user: 1, _id: -1 });
module.exports = mongoose.model("CommerceOrder", schema);
