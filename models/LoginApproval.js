/** Yêu cầu đăng nhập: token/mã chỉ lưu hash, tự xóa sau 10 phút. */
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    challengeHash: { type: String, required: true, unique: true, select: false },
    codeHash: { type: String, required: true, select: false },
    credentialHash: { type: String, required: true, select: false },
    passkey: { type: mongoose.Schema.Types.ObjectId, ref: "Passkey", default: null },
    credentialVerified: { type: Boolean, default: false },
    browserHash: { type: String, select: false },
    ip: { type: String, maxlength: 160, default: "" },
    deviceHints: { model: String, platformVersion: String },
    userAgent: { type: String, maxlength: 1000, default: "" },
    state: { type: String, enum: ["pending", "approved", "rejected", "consumed"], default: "pending" },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ user: 1, state: 1, createdAt: -1 });
module.exports = mongoose.model("LoginApproval", schema);
