const mongoose = require("mongoose");

// Only hashes and state; no provider token, password, session cookie or raw native proof.
const schema = new mongoose.Schema(
  {
    idHash: { type: String, required: true, unique: true },
    policyHash: { type: String, required: true },
    proofHash: { type: String, required: true },
    ownerHash: { type: String, required: true },
    identifierHash: { type: String, required: true },
    action: { type: String, enum: ["login", "register", "forgot_password"], required: true },
    expiresAt: { type: Date, required: true },
    verifiedAt: { type: Date, default: null },
    usedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("NativeCaptcha", schema);
