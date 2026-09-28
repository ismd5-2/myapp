/**
 * Cặp khoá VAPID dùng cho Web Push (private key được mã hoá trước khi lưu).
 */
const mongoose = require("mongoose");
module.exports = mongoose.model(
  "PushConfig",
  new mongoose.Schema(
    {
      _id: { type: String, default: "webpush" },
      publicKey: { type: String, required: true },
      privateKey: { type: String, required: true, select: false }
    },
    { timestamps: true, versionKey: false }
  )
);
