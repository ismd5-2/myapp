"use strict";
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    owner: { type: mongoose.Schema.Types.ObjectId, required: true },
    fingerprint: String,
    prefix: String,
    time: String,
    next: Date,
    last: Date,
    summary: String,
    cursor: { type: String, default: "0" }
  },
  { versionKey: false, timestamps: true }
);
module.exports = mongoose.model("RedisCleanup", schema);
