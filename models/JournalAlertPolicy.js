"use strict";
const mongoose = require("mongoose");

const policy = new mongoose.Schema(
  {
    _id: String,
    revision: { type: Number, required: true },
    enabled: { type: Boolean, required: true },
    events: [String],
    recipients: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    appliesFrom: Date
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("JournalAlertPolicy", policy);
