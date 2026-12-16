"use strict";
// Only summaries and service state. Session identifiers stay on Session/Visit.
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    kind: { type: String, required: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    at: { type: Date, default: Date.now },
    until: { type: Date, expires: 0 },
    value: mongoose.Schema.Types.Mixed
  },
  { versionKey: false }
);
schema.index({ kind: 1, at: -1 });
module.exports = mongoose.model("AnalyticsRecord", schema);
