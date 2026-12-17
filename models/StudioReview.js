"use strict";
const mongoose = require("mongoose"),
  { ObjectId, Mixed } = mongoose.Schema.Types;
const schema = new mongoose.Schema(
  {
    _id: String,
    requester: ObjectId,
    reviewer: ObjectId,
    author: ObjectId,
    revision: Number,
    liveRevision: Number,
    theme: Mixed,
    schedule: Mixed,
    snapshot: Mixed,
    digest: String,
    noticePending: Boolean,
    decidedAt: Date,
    status: String,
    note: String,
    reason: String,
    publication: Number
  },
  { timestamps: true, minimize: false, versionKey: false }
);
schema.index({ status: 1, createdAt: -1 });
module.exports = mongoose.model("StudioReview", schema);
