const mongoose = require("mongoose");
module.exports = mongoose.model(
  "RepairDispatch",
  new mongoose.Schema(
    {
      target: String,
      host: String,
      nodeRevision: Number,
      sourceSha: String,
      actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      action: { type: String, enum: ["catalog", "preview", "execute"] },
      tool: String,
      runId: String,
      status: { type: String, enum: ["queued", "running", "completed", "failed", "unknown"], default: "queued" },
      owner: String,
      leaseUntil: Date,
      result: mongoose.Schema.Types.Mixed,
      error: String,
      expiresAt: Date,
      purgeAt: { type: Date, expires: 0 }
    },
    { timestamps: true, versionKey: false }
  ).index({ target: 1, status: 1, _id: 1 })
);
