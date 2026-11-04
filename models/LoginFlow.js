const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    type: { type: String, enum: ["oauth", "oauth_result", "telegram_link", "telegram_otp"], required: true },
    tokenHash: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    session: { type: mongoose.Schema.Types.ObjectId, ref: "AuthSession", default: null },
    provider: String,
    browserHash: { type: String, select: false },
    credentialHash: { type: String, select: false },
    codeHash: { type: String, select: false },
    nonce: { type: String, select: false },
    verifier: { type: String, select: false },
    configHash: { type: String, select: false },
    privacyConsent: { type: Boolean, default: false },
    redirect: { type: String, default: "/" },
    attempts: { type: Number, default: 0 },
    usedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ user: 1, type: 1, usedAt: 1 });
module.exports = mongoose.model("LoginFlow", schema);
