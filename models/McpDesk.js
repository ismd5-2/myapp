"use strict";
const mongoose = require("mongoose");
const { Schema } = mongoose;
const record = new Schema(
  {
    owner: { type: Schema.Types.ObjectId, required: true },
    project: { type: String, required: true },
    slot: { type: String, required: true },
    revision: { type: String, required: true },
    secret: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
record.index({ owner: 1, project: 1, slot: 1 }, { unique: true });
record.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const meter = new Schema({ _id: String, used: Number, expiresAt: Date }, { versionKey: false });
meter.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = { Record: mongoose.model("McpDeskRecord", record), Meter: mongoose.model("McpDeskMeter", meter) };
