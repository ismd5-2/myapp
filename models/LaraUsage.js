"use strict";
const mongoose = require("mongoose");

// Only opaque key references and counters. Never store credentials or translation text here.
module.exports = mongoose.model(
  "LaraUsage",
  new mongoose.Schema(
    {
      _id: String,
      limit: Number,
      resetDay: Number,
      days: mongoose.Schema.Types.Mixed,
      active: [{ _id: false, token: String, until: Number }],
      revision: Number,
      lastUsedAt: Number,
      rateUntil: Number,
      quotaUntil: Number,
      calibratedAt: Number
    },
    { versionKey: false }
  )
);
