"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  scriptId: { type: String, required: true, index: true, maxlength: 64 },
  deviceId: { type: mongoose.Schema.Types.ObjectId, required: true },
  type: { type: String, enum: ["interval", "webhook"], required: true },
  intervalMs: { type: Number, default: null },
  enabled: { type: Boolean, default: false },
  nextRunAt: { type: Date, default: null },
  lastRunAt: { type: Date, default: null },
  lastResult: { type: String, enum: ["none", "ok", "failed", "skipped"], default: "none" },
  revision: { type: Number, required: true, default: 1, min: 1 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true, versionKey: false, strict: "throw" });
schema.index({ enabled: 1, nextRunAt: 1 });
schema.index({ scriptId: 1, deviceId: 1, type: 1 }, { unique: true });
module.exports = mongoose.model("AndroidAutomationTrigger", schema);
