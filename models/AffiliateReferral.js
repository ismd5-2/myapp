const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    buyer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    referrer: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    click: { type: mongoose.Schema.Types.ObjectId, default: null },
    expiresAt: { type: Date, default: null }
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);
schema.index({ referrer: 1, expiresAt: 1 });
module.exports = mongoose.model("AffiliateReferral", schema);
