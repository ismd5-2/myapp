/**
 * Log hệ thống mức warn/error được lưu lại để xem trong trang quản trị.
 */
const mongoose = require("mongoose");

const systemLogSchema = new mongoose.Schema(
  {
    time: { type: Date, default: Date.now, index: true },
    level: { type: String, enum: ["warn", "error"], required: true },
    message: { type: String, required: true },
    requestId: String,
    method: String,
    path: String,
    statusCode: Number,
    details: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true, versionKey: false }
);

systemLogSchema.index({ requestId: 1, _id: -1 });
systemLogSchema.index({ "details.traceId": 1, _id: -1 });

module.exports = mongoose.model("SystemLog", systemLogSchema);
