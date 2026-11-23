"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    sha: { type: String, required: true, index: true },
    channel: { type: String, required: true, index: true },
    checkedAt: Date,
    leaseUntil: Date,
    token: String,
    expiresAt: { type: Date, expires: 0 },
    report: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { versionKey: false }
);
schema.index({ channel: 1, checkedAt: -1 });
module.exports = mongoose.model("SeoReleaseCheck", schema);
