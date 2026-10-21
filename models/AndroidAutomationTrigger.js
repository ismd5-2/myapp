"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    scriptId: { type: String, required: true, maxlength: 64 },
    scriptRevision: { type: Number, required: true, min: 1 },
    deviceId: { type: mongoose.Schema.Types.ObjectId, required: true },
    type: { type: String, enum: ["interval", "webhook"], required: true },
    intervalMs: { type: Number, default: null },
    enabled: { type: Boolean, default: false },
    nextRunAt: { type: Date, default: null },
    lastRunAt: { type: Date, default: null },
    lastRunId: { type: String, default: "", maxlength: 36 },
    lastResult: { type: String, enum: ["none", "running", "ok", "failed", "skipped", "unknown"], default: "none" },
    reason: { type: String, default: "", maxlength: 64 },
    revision: { type: Number, required: true, default: 1, min: 1 },
    session: { type: mongoose.Schema.Types.ObjectId, ref: "AuthSession", required: true, select: false },
    secretCipher: { type: String, default: "", select: false },
    runToken: { type: String, default: null, select: false },
    leaseUntil: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
  },
  { timestamps: true, versionKey: false, strict: "throw" }
);
schema.index({ enabled: 1, type: 1, nextRunAt: 1 });
schema.index({ createdBy: 1, _id: 1 });
schema.index({ createdBy: 1, scriptId: 1, deviceId: 1, type: 1 }, { unique: true });
module.exports = mongoose.model("AndroidAutomationTrigger", schema);
