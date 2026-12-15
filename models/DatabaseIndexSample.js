"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    database: { type: String, required: true },
    collectionName: { type: String, required: true },
    bucket: { type: Date, required: true },
    measuredAt: { type: Date, required: true },
    lastViewedAt: Date,
    state: { type: String, required: true },
    nodes: { type: [mongoose.Schema.Types.Mixed], default: [] },
    storageBytes: Number,
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ database: 1, collectionName: 1, bucket: -1 }, { unique: true });
schema.index({ lastViewedAt: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("DatabaseIndexSample", schema);
