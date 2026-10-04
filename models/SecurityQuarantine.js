const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    ip: { type: String, required: true, unique: true, index: true, trim: true, maxlength: 80 },
    reason: { type: String, default: "", maxlength: 500 },
    score: { type: Number, default: 0, min: 0, max: 200 },
    source: { type: String, enum: ["automatic", "manual"], default: "automatic", index: true },
    mode: { type: String, enum: ["local", "managed_challenge", "block"], default: "local" },
    country: { type: String, default: "", maxlength: 8 },
    cloudflareRuleId: { type: String, default: "", maxlength: 80 },
    expiresAt: { type: Date, required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("SecurityQuarantine", schema);
