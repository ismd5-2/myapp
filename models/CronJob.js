const mongoose = require("mongoose");

const cronJobSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true },
  task: { type: String, enum: ["backup"], required: true },
  enabled: { type: Boolean, default: true, index: true },
  schedule: {
    type: { type: String, enum: ["interval", "daily"], default: "daily" },
    intervalMinutes: { type: Number, min: 1, default: 1440 },
    time: { type: String, default: "03:00", validate: { validator: value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value), message: "Invalid daily time" } }
  },
  lastRunAt: { type: Date, default: null },
  nextRunAt: { type: Date, default: null, index: true },
  lastStatus: { type: String, enum: ["idle", "running", "success", "failed"], default: "idle" },
  lastMessage: { type: String, default: "" }
}, { timestamps: true, versionKey: false });

cronJobSchema.index({ enabled: 1, nextRunAt: 1 });
module.exports = mongoose.model("CronJob", cronJobSchema);
