"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: mongoose.Schema.Types.ObjectId,
    hash: { type: String, required: true },
    payload: { type: String, required: true, select: false }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ createdAt: 1 });
module.exports = mongoose.model("EmailBatchContent", schema);
