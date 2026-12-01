const mongoose = require("mongoose");

const taskCenterSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: "default" },
    version: { type: Number, default: 1 },
    successRetentionDays: { type: Number, enum: [7, 14, 30, 60, 90], default: 30 },
    failedRetentionDays: { type: Number, enum: [30, 60, 90, 180, 365], default: 90 },
    criticalRetentionDays: { type: Number, enum: [90, 180, 365, -1], default: 180 },
    logRetentionDays: { type: Number, enum: [7, 14, 30, 60, 90], default: 14 },
    protectActiveTasks: { type: Boolean, default: true },
    protectUnresolvedBlockedTasks: { type: Boolean, default: true },
    protectUnreconciledJournal: { type: Boolean, default: true },
    autoPurgeEnabled: { type: Boolean, default: false },
    notificationsEnabled: { type: Boolean, default: false },
    notificationsEnabledAt: { type: Date, default: null },
    notificationCooldownSeconds: { type: Number, min: 60, max: 86400, default: 900 }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("TaskCenterSettings", taskCenterSettingsSchema);
