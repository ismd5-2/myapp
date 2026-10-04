/**
 * Token dùng một lần: xác minh email, đặt lại mật khẩu, thử thách 2FA.
 * Chỉ lưu hash; TTL index tự dọn token quá hạn.
 */
const mongoose = require("mongoose");

const authTokenSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    type: {
      type: String,
      enum: ["email_verify", "password_reset", "2fa_challenge"],
      required: true,
      index: true
    },
    // unique đã ngầm tạo index, không cần index: true.
    tokenHash: {
      type: String,
      required: true,
      unique: true
    },
    // Không khai báo index: true ở đây — TTL index bên dưới đã tạo index trên expiresAt.
    expiresAt: {
      type: Date,
      required: true
    },
    usedAt: {
      type: Date,
      default: null
    },
    passkey: { type: mongoose.Schema.Types.ObjectId, ref: "Passkey", default: null },
    browserHash: { type: String, select: false }
  },
  { timestamps: true, versionKey: false }
);

// MongoDB tự xoá token quá hạn (TTL monitor chạy mỗi ~60 giây).
authTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
authTokenSchema.index({ user: 1, type: 1, usedAt: 1 });

module.exports = mongoose.model("AuthToken", authTokenSchema);
