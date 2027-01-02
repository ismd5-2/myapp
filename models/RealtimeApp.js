const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    slot: { type: Number, required: true },
    appId: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    key: { type: String, required: true, unique: true },
    secretEncrypted: { type: String, required: true, select: false },
    revision: { type: Number, default: 1 },
    keyVersion: { type: Number, default: 1 },
    paused: { type: Boolean, default: false },
    blocked: { type: Boolean, default: false },
    reason: { type: String, maxlength: 256, default: "" },
    origins: { type: [String], default: [] },
    connections: { type: Number, default: 25, min: 1, max: 500 },
    rate: { type: Number, default: 10, min: 1, max: 100 },
    reads: { type: Number, default: 5, min: 1, max: 100 },
    payload: { type: Number, default: 10, min: 1, max: 16 },
    channels: { type: Number, default: 5, min: 1, max: 10 }
  },
  { timestamps: true }
);
schema.index({ ownerId: 1, slot: 1 }, { unique: true });
module.exports = mongoose.model("RealtimeApp", schema);
