"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    transfer: String,
    position: Number,
    expiresAt: { type: Date, required: true }
  },
  { strict: false, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ transfer: 1, position: 1 });
module.exports = mongoose.model("StudioTransfer", schema);
