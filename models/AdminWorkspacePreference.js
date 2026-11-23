"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    preset: { type: String, enum: ["operations", "support", "commerce"] },
    incidentFilters: { type: Map, of: String, default: {} }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AdminWorkspacePreference", schema);
