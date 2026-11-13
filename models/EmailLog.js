/**
 * Lịch sử email đã gửi. Trang quản trị lưu đầy đủ nội dung đã gửi để đối soát và chẩn đoán SMTP.
 */
const mongoose = require("mongoose");

const emailLogSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ["sent", "failed", "unknown"], required: true, index: true },
    transportOutcome: { type: String, enum: ["accepted", "rejected", "unknown"], default: "unknown" },
    deliveryStatus: { type: String, enum: ["unknown", "delivered", "bounced", "complaint"], default: "unknown" },
    deliveryCheckedAt: Date,
    from: String,
    to: [String],
    subject: String,
    text: String,
    html: String,
    messageId: String,
    outboxId: mongoose.Schema.Types.ObjectId,
    batchId: mongoose.Schema.Types.ObjectId,
    accepted: [String],
    rejected: [String],
    response: String,
    error: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { timestamps: true, versionKey: false }
);

emailLogSchema.index({ createdAt: -1 });
emailLogSchema.index({ outboxId: 1, createdAt: -1 });
emailLogSchema.index({ batchId: 1 });
module.exports = mongoose.model("EmailLog", emailLogSchema);
