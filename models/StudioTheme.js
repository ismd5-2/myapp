"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true },
    version: { type: Number, required: true },
    name: { type: String, required: true },
    description: String,
    cover: String,
    assets: [mongoose.Schema.Types.Mixed],
    draft: { type: mongoose.Schema.Types.Mixed, required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, required: true },
    archived: { type: Boolean, default: false }
  },
  { minimize: false, id: false, timestamps: true, versionKey: false }
);
schema.index({ id: 1, version: -1 });
module.exports = mongoose.model("StudioTheme", schema);
