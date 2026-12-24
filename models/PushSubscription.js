/**
 * Đăng ký Web Push, gắn với một phiên đăng nhập cụ thể; hết hạn cùng phiên đó.
 */
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    session: { type: mongoose.Schema.Types.ObjectId, ref: "AuthSession", required: true },
    endpoint: { type: String, required: true, unique: true, maxlength: 2048 },
    keys: { p256dh: String, auth: String },
    language: {
      type: String,
      validate: value => require("../services/languageTags").canonical(value) === value,
      default: "vi"
    },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("PushSubscription", schema);
