"use strict";
const mongoose = require("mongoose");
const version = new mongoose.Schema(
  {
    number: { type: Number, required: true },
    artifact: { type: mongoose.Schema.Types.Mixed, required: true },
    createdAt: { type: Date, required: true }
  },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: 120 },
    revision: { type: Number, default: 1, required: true },
    accessRevision: { type: Number, default: 1, required: true },
    sharedWith: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    versions: { type: [version], default: [] }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ createdBy: 1, _id: 1 });
schema.index({ sharedWith: 1, _id: 1 });
module.exports = mongoose.model("AndroidAutomationPackage", schema);
