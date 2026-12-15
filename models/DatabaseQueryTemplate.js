"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "User" },
    database: { type: String, required: true },
    collectionName: { type: String, required: true },
    kind: { type: String, enum: ["saved", "history"], required: true },
    name: { type: String, maxlength: 96 },
    shared: { type: Boolean, default: false },
    favorites: [mongoose.Schema.Types.ObjectId],
    shape: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: Date
  },
  { timestamps: true, minimize: false, versionKey: false }
);
schema.index({ owner: 1, database: 1, collectionName: 1, kind: 1, updatedAt: -1 });
schema.index({ database: 1, collectionName: 1, shared: 1, updatedAt: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("DatabaseQueryTemplate", schema);
