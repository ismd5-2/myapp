"use strict";

const mongoose = require("mongoose");

const versionSchema = new mongoose.Schema(
  {
    number: { type: Number, required: true },
    digest: { type: String, required: true },
    workflow: { type: mongoose.Schema.Types.Mixed, required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    createdAt: { type: Date, required: true }
  },
  { _id: false, versionKey: false }
);
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true, maxlength: 64 },
    revision: { type: Number, required: true, min: 1, default: 1 },
    title: { type: String, required: true, maxlength: 120 },
    enabled: { type: Boolean, default: false },
    scopes: { type: [String], default: [] },
    versions: { type: [versionSchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AndroidAutomationScript", schema);
