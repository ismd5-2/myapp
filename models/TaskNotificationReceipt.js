const mongoose = require("mongoose");

/** Dedupe receipts for task notifications (EX08). */
const taskNotificationReceiptSchema = new mongoose.Schema(
  {
    dedupeKey: { type: String, required: true, unique: true, index: true, maxlength: 300 },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: "SystemTask", default: null, index: true },
    eventType: { type: String, default: "", maxlength: 60 },
    channel: { type: String, default: "", maxlength: 40 },
    recipientRef: { type: String, default: "", maxlength: 200 },
    status: { type: String, enum: ["sent", "failed", "muted", "grouped"], default: "sent" },
    attempts: { type: Number, default: 1 },
    lastError: { type: String, default: "", maxlength: 500 }
  },
  { timestamps: true, versionKey: false }
);

taskNotificationReceiptSchema.index({ createdAt: -1 });

module.exports = mongoose.model("TaskNotificationReceipt", taskNotificationReceiptSchema);
