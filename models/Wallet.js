const mongoose = require("mongoose");
const MAX_BALANCE = 1_000_000_000_000;
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    currency: { type: String, enum: ["VND"], default: "VND" },
    balance: { type: Number, default: 0, min: 0, max: MAX_BALANCE, validate: Number.isSafeInteger },
    revision: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("Wallet", schema);
