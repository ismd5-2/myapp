"use strict";
const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    userId: { type: String, required: true },
    host: { type: String, required: true, maxlength: 253 },
    port: { type: Number, required: true, min: 1, max: 65535 },
    fingerprint: { type: String, required: true, match: /^SHA256:[A-Za-z0-9+/]{43}$/ }
  },
  { timestamps: true }
);
schema.index({ userId: 1, host: 1, port: 1 }, { unique: true });
module.exports = mongoose.model("SshKnownHost", schema);
