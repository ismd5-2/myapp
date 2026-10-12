const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    referrer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceOrder", required: true, unique: true },
    reference: { type: String, required: true },
    amount: { type: Number, required: true, min: 1, max: 1000000000000, validate: Number.isSafeInteger },
    policy: { type: [mongoose.Schema.Types.Mixed], required: true },
    status: { type: String, enum: ["pending", "available", "paid", "canceled"], default: "pending" },
    reason: { type: String, default: "", maxlength: 500 },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    approvedAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    paidAmount: { type: Number, default: 0 },
    offset: { type: Number, default: 0 },
    payment: { type: mongoose.Schema.Types.ObjectId, default: null },
    reversal: { type: mongoose.Schema.Types.ObjectId, default: null },
    recovered: { type: Number, default: 0 },
    debtAdded: { type: Number, default: 0 }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ referrer: 1, _id: -1 });
schema.index({ status: 1, _id: -1 });
module.exports = mongoose.model("AffiliateCommission", schema);
