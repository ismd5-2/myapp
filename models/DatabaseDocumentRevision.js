"use strict";
const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    database: { type: String, required: true, index: true },
    collectionName: { type: String, required: true },
    documentId: { type: String, required: true },
    operation: { type: String, enum: ["create", "update", "delete", "restore"], required: true },
    before: { type: mongoose.Schema.Types.Mixed, default: null },
    batchId: { type: mongoose.Schema.Types.ObjectId, ref: "DatabaseJob" },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ database: 1, collectionName: 1, documentId: 1, createdAt: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("DatabaseDocumentRevision", schema);
