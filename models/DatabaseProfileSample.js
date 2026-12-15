"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    database: { type: String, required: true },
    collectionName: { type: String, required: true },
    measuredAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    summary: { type: mongoose.Schema.Types.Mixed, required: true }
  },
  { versionKey: false, minimize: false }
);
schema.index({ database: 1, collectionName: 1, measuredAt: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("DatabaseProfileSample", schema);
