"use strict";
const mongoose = require("mongoose");

const activity = new mongoose.Schema({ id: String, name: String, startedAt: Date, attempt: Number }, { _id: false });
const schema = new mongoose.Schema(
  {
    _id: String,
    kind: { type: String, enum: ["core", "fleet"], required: true },
    nodeId: String,
    host: String,
    role: String,
    environment: String,
    pid: Number,
    version: String,
    releaseSha: String,
    lastSeenAt: Date,
    purgeAt: Date,
    health: String,
    draining: Boolean,
    concurrency: Number,
    activity: [activity]
  },
  { versionKey: false }
);
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("WorkerPresence", schema);
