/**
 * Lịch sử từng lần chạy của một cron job (trạng thái, thời lượng, lỗi).
 */
const mongoose = require("mongoose");

const cronRunSchema = new mongoose.Schema(
  {
    job: { type: mongoose.Schema.Types.ObjectId, ref: "CronJob", required: true, index: true },
    jobName: { type: String, required: true, maxlength: 120 },
    task: {
      type: String,
      enum: [
        "backup",
        "backup_verify",
        "disaster_recovery_drill",
        "http",
        "tmproxy",
        "backup_cleanup",
        "audit_cleanup",
        "analytics_cleanup",
        "email_cleanup",
        "system_log_cleanup",
        "retention_cleanup"
      ],
      required: true
    },
    status: { type: String, enum: ["success", "failed"], required: true, index: true },
    message: { type: String, default: "", maxlength: 500 },
    httpStatus: { type: Number, default: null },
    durationMs: { type: Number, default: null },
    response: { type: String, default: "", maxlength: 1048576 },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);

cronRunSchema.index({ job: 1, createdAt: -1, _id: -1 });
module.exports = mongoose.model("CronRun", cronRunSchema);
