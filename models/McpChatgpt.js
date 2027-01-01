"use strict";
const mongoose = require("mongoose");
const { Schema } = mongoose;
// One fenced writer per owner across replicas. Neither OAuth family, prompts,
// scoped memories nor chat drafts are stored as queryable fields.
const schema = new Schema(
  {
    _id: Schema.Types.ObjectId,
    revision: { type: Number, default: 0 },
    secret: { type: String, select: false },
    lease: { type: String, select: false },
    until: Date,
    device: Schema.Types.ObjectId,
    enabled: Boolean,
    nextAt: Date,
    origin: String,
    emergencyEpoch: String,
    operationsRevision: String,
    serverRevision: String
  },
  { versionKey: false, timestamps: true }
);
schema.index({ enabled: 1, nextAt: 1 });
module.exports = mongoose.model("McpChatgpt", schema);
