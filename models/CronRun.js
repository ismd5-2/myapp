/**
 * Lịch sử từng lần chạy của một cron job (trạng thái, thời lượng, lỗi).
 */
const mongoose = require("mongoose");

const cronRunSchema = new mongoose.Schema(
  {
    job: { type: mongoose.Schema.Types.ObjectId, ref: "CronJob", required: true, index: true },
    runId: { type: String, default: undefined },
    trigger: { type: String, enum: ["scheduled", "manual"], default: "scheduled" },
    actor: { type: mongoose.Schema.Types.ObjectId, default: null },
    systemTaskId: { type: String, default: "" },
    taskCenterProgress: mongoose.Schema.Types.Mixed,
    snapshot: mongoose.Schema.Types.Mixed,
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
    status: { type: String, enum: ["running", "success", "failed", "interrupted"], required: true, index: true },
    message: { type: String, default: "", maxlength: 500 },
    httpStatus: { type: Number, default: null },
    durationMs: { type: Number, default: null },
    response: { type: String, default: "", maxlength: 1048576 },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

cronRunSchema.index({ job: 1, createdAt: -1, _id: -1 });
cronRunSchema.index({ runId: 1 }, { unique: true, sparse: true });
module.exports = mongoose.model("CronRun", cronRunSchema);
