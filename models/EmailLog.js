/**
 * Lịch sử email đã gửi. Trang quản trị lưu đầy đủ nội dung đã gửi để đối soát và chẩn đoán SMTP.
 */
const mongoose = require("mongoose");

const emailLogSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ["sent", "failed"], required: true, index: true },
    from: String,
    to: [String],
    subject: String,
    text: String,
    html: String,
    messageId: String,
    accepted: [String],
    rejected: [String],
    response: String,
    error: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { timestamps: true, versionKey: false }
);

emailLogSchema.index({ createdAt: -1 });
module.exports = mongoose.model("EmailLog", emailLogSchema);
