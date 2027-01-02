/**
 * Định nghĩa tác vụ định kỳ: loại tác vụ, lịch chạy, cấu hình HTTP/dọn dẹp.
 */
const mongoose = require("mongoose");

const cronJobSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true, maxlength: 120 },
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
    archivedAt: { type: Date, default: null },
    misfirePolicy: { type: String, enum: ["once", "skip"], default: "once" },
    recoveryPolicy: { type: String, enum: ["waiting", "managed", "manual"] },
    recoveryFailures: { type: Number, min: 0, max: 5 },
    enabled: { type: Boolean, default: true, index: true },
    schedule: {
      type: { type: String, enum: ["interval", "daily", "weekly", "monthly"], default: "daily" },
      timezone: { type: String, default: "UTC" },
      intervalMinutes: { type: Number, min: 5 / 60, max: 525600, default: 1440 },
      intervalSeconds: { type: Number, min: 5, max: 31536000, default: undefined },
      time: {
        type: String,
        default: "03:00",
        validate: { validator: value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value), message: "Invalid daily time" }
      },
      weekdays: { type: [Number], default: [] },
      monthDays: { type: [Number], default: [] },
      expiresAt: { type: Date, default: null }
    },
    cleanup: {
      retentionDays: { type: Number, min: 1, max: 3650, default: 30 }
    },
    request: {
      url: { type: String, default: "" },
      method: { type: String, enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], default: "GET" },
      headers: { type: Map, of: String, default: {} },
      body: { type: String, default: "" },
      timeoutSeconds: { type: Number, min: 1, max: 300, default: 10 },
      redirectSuccess: { type: Boolean, default: false },
      outbound: { type: String, maxlength: 36, default: "inherit" },
      saveResponse: { type: Boolean, default: true }
    },
    runId: { type: String, default: null },
    runOwner: { type: String, default: "" },
    runStartedAt: { type: Date, default: null },
    leaseExpiresAt: { type: Date, default: null, index: true },
    lastRunAt: { type: Date, default: null },
    nextRunAt: { type: Date, default: null, index: true },
    lastStatus: { type: String, enum: ["idle", "running", "success", "failed"], default: "idle" },
    lastMessage: { type: String, default: "" },
    lastHttpStatus: { type: Number, default: null },
    lastDurationMs: { type: Number, default: null }
  },
  { timestamps: true, versionKey: false }
);

cronJobSchema.index({ enabled: 1, nextRunAt: 1 });
cronJobSchema.index({ task: 1, name: 1, _id: 1 });
module.exports = mongoose.model("CronJob", cronJobSchema);
