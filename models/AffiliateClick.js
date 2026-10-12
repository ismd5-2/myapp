const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true, select: false },
    referrer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, required: true },
    consumedUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("AffiliateClick", schema);
