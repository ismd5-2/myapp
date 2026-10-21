"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true, match: /^[a-f0-9-]{36}$/i },
    scriptId: { type: String, required: true, maxlength: 64, index: true },
    revision: { type: Number, required: true, min: 1 },
    device: { type: mongoose.Schema.Types.ObjectId, ref: "AndroidDevice", required: true, index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    session: { type: String, required: true },
    state: { type: String, enum: ["running", "succeeded", "failed", "unknown"], required: true, default: "running" },
    stepCount: { type: Number, default: 0, min: 0 },
    lastStep: { type: String, default: "", maxlength: 120 },
    lastType: { type: String, default: "", maxlength: 24 },
    lastStatus: { type: String, enum: ["", "started", "completed"], default: "" },
    reason: { type: String, default: "", maxlength: 64 },
    finishedAt: { type: Date, default: null },
    leaseUntil: { type: Date, default: null },
    expiresAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ actor: 1, session: 1, createdAt: -1 });
module.exports = mongoose.model("AndroidAutomationRun", schema);
