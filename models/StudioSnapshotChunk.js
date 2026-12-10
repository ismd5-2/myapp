"use strict";
const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    bundle: String,
    position: Number,
    payload: Buffer,
    state: String,
    cleanupAt: Date,
    retireAt: Date
  },
  { versionKey: false }
);
schema.index({ bundle: 1, position: 1 });
schema.index({ cleanupAt: 1 });
schema.index({ retireAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("StudioSnapshotChunk", schema);
