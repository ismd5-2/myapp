const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    code: { type: String, required: true, unique: true },
    clicks: { type: Number, default: 0 },
    debt: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
    revision: { type: Number, default: 0 }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AffiliateAccount", schema);
