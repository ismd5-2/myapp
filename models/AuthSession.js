/**
 * Phiên đăng nhập. Chỉ lưu SHA-256 của JWT (tokenHash) nên rò rỉ DB không
 * tái tạo được token. TTL index tự xoá phiên hết hạn.
 */
const mongoose = require("mongoose");

const authSessionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    // unique đã ngầm tạo index, không cần index: true.
    tokenHash: {
      type: String,
      required: true,
      unique: true
    },
    deviceHints: { model: String, platformVersion: String },
    userAgent: {
      type: String,
      default: ""
    },
    ip: {
      type: String,
      default: ""
    },
    lastUsedAt: {
      type: Date,
      default: Date.now
    },
    // Không khai báo index: true ở đây — TTL index bên dưới đã tạo index trên expiresAt.
    expiresAt: {
      type: Date,
      required: true
    },
    revokedAt: {
      type: Date,
      default: null
    },
    reauthenticatedAt: { type: Date, default: null },
    adminActionAt: { type: Date, default: null },
    adminReauthRequired: { type: Boolean, default: true },
    adminTrustVersion: { type: Number, default: 0 },
    credentialVerifiedAt: { type: Date, default: null },
    adminDevice: { type: mongoose.Schema.Types.ObjectId, ref: "AdminTrustedDevice", default: null }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

// MongoDB tự xoá phiên hết hạn.
authSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

authSessionSchema.index({
  user: 1,
  revokedAt: 1
});

module.exports = mongoose.model("AuthSession", authSessionSchema);
