"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    token: { type: String, required: true },
    session: { type: String, required: true },
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false, timestamps: true }
);

module.exports = mongoose.model("AndroidAutomationLease", schema);
