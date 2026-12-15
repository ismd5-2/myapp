"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    bucket: { type: String, required: true },
    group: { type: String, enum: ["manifest", "input", "rows", "result", "output"], required: true },
    seq: { type: Number, required: true },
    digest: String,
    data: Buffer,
    meta: mongoose.Schema.Types.Mixed,
    keys: [String],
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ owner: 1, bucket: 1, group: 1, seq: 1 }, { unique: true });
schema.index({ owner: 1, bucket: 1, group: 1, keys: 1 }, { partialFilterExpression: { "keys.0": { $exists: true } } });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("DatabaseTransferPart", schema);
