"use strict";
const mongoose = require("mongoose");
const { ObjectId, Mixed } = mongoose.Schema.Types;
const schema = new mongoose.Schema(
  {
    owner: { type: ObjectId, required: true, ref: "User" },
    kind: { type: String, required: true },
    database: { type: String, required: true },
    collectionName: { type: String, required: true },
    payload: { type: Mixed, required: true },
    digest: { type: String, required: true },
    review: { type: Boolean, required: true },
    approver: { type: ObjectId, ref: "User" },
    approvedDigest: String,
    validUntil: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    status: {
      type: String,
      required: true,
      enum: [
        "preview",
        "pending",
        "approved",
        "rejected",
        "queued",
        "running",
        "paused",
        "cancelled",
        "completed",
        "partial",
        "failed"
      ]
    },
    queueId: ObjectId,
    taskId: ObjectId,
    workerToken: String,
    command: String,
    processed: { type: Number, default: 0 },
    applied: { type: Number, default: 0 },
    skipped: { type: Number, default: 0 },
    total: { type: Number, required: true },
    results: { type: [Mixed], default: [] },
    checkpoint: { type: Mixed, default: {} },
    error: String,
    dedupeKey: String
  },
  { timestamps: true, versionKey: false, minimize: false }
);
schema.index({ database: 1, collectionName: 1, kind: 1, owner: 1, _id: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } });
module.exports = mongoose.model("DatabaseJob", schema);
