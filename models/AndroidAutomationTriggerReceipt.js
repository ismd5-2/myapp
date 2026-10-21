"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true, maxlength: 140 },
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("AndroidAutomationTriggerReceipt", schema);
