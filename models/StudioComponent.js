"use strict";
const mongoose = require("mongoose");
// Immutable per-owner revisions. A deterministic ID serializes competing writes, including archive markers.
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true },
    version: { type: Number, required: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true },
    archived: { type: Boolean, default: false },
    source: mongoose.Schema.Types.Mixed,
    digest: String
  },
  { minimize: false, timestamps: true, versionKey: false, id: false }
);
schema.index({ owner: 1, id: 1, version: -1 });
module.exports = mongoose.model("StudioComponent", schema);
