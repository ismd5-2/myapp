const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String },
    enabled: { type: Boolean, default: false },
    windowDays: { type: Number, default: 30, min: 1, max: 365, validate: Number.isSafeInteger },
    mode: { type: String, enum: ["off", "percent", "fixed"], default: "off" },
    value: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
    revision: { type: Number, default: 0 },
    fence: { type: Number, default: 0 }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AffiliatePolicy", schema);
