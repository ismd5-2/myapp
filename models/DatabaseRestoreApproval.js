"use strict";
const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    database: { type: String, required: true, index: true },
    collectionName: { type: String, required: true },
    documentId: { type: String, required: true },
    backupId: { type: String, required: true },
    revision: { type: String, default: null },
    reason: { type: String, required: true, maxlength: 240 },
    status: {
      type: String,
      required: true,
      default: "pending",
      enum: ["pending", "approved", "rejected", "executing", "executed", "failed"]
    },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "User" },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, default: null, ref: "User" },
    executedBy: { type: mongoose.Schema.Types.ObjectId, default: null, ref: "User" },
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, required: true },
    approvedAt: { type: Date, default: null },
    executedAt: { type: Date, default: null },
    result: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ database: 1, collectionName: 1, createdAt: -1 });
schema.index({ status: 1, expiresAt: 1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("DatabaseRestoreApproval", schema);
