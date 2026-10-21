"use strict";
const mongoose = require("mongoose");
const job = new mongoose.Schema(
  {
    deviceId: { type: mongoose.Schema.Types.ObjectId, ref: "AndroidDevice", required: true },
    state: {
      type: String,
      enum: ["queued", "waiting", "running", "succeeded", "failed", "skipped", "unknown", "cancelled"],
      default: "queued"
    },
    baselineConnection: { type: String, default: null },
    runToken: { type: String, default: null, select: false },
    leaseUntil: { type: Date, default: null },
    nextAt: { type: Date, default: Date.now },
    runId: { type: String, default: "" },
    completed: { type: Number, default: 0 },
    lastStep: { type: String, default: "", maxlength: 120 },
    lastType: { type: String, default: "", maxlength: 24 },
    reason: { type: String, default: "", maxlength: 80 }
  },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true, match: /^[a-f0-9-]{36}$/i },
    scriptId: { type: String, required: true, maxlength: 64 },
    scriptRevision: { type: Number, required: true },
    maxParallel: { type: Number, required: true, min: 1, max: 3 },
    continuous: { type: Boolean, default: true },
    offlinePolicy: { type: String, enum: ["skip", "wait"], default: "wait" },
    startWhen: { type: String, enum: ["now", "next_online"], default: "now" },
    cancelled: { type: Boolean, default: false },
    revision: { type: Number, default: 1 },
    digest: { type: String, required: true, select: false },
    session: { type: String, required: true, select: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    jobs: { type: [job], required: true },
    expiresAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ createdBy: 1, _id: 1 });
schema.index({ cancelled: 1, updatedAt: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("AndroidAutomationBatch", schema);
