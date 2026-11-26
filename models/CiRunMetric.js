"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    repositoryId: { type: Number, required: true },
    runId: { type: Number, required: true },
    attempt: { type: Number, required: true },
    workflow: { type: String, required: true, maxlength: 180 },
    conclusion: { type: String, required: true, maxlength: 50 },
    completedAt: { type: Date, required: true },
    hostedSeconds: { type: Number, required: true, min: 0 },
    selfHostedSeconds: { type: Number, required: true, min: 0 },
    unknownSeconds: { type: Number, required: true, min: 0 },
    observedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ repositoryId: 1, runId: 1, attempt: 1 }, { unique: true });
schema.index({ repositoryId: 1, completedAt: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.models.CiRunMetric || mongoose.model("CiRunMetric", schema);
