const mongoose = require("mongoose");

const rule = new mongoose.Schema(
  {
    id: String,
    host: String,
    path: String,
    method: String,
    layers: [String],
    note: String,
    enabled: Boolean,
    source: String,
    reason: String
  },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    _id: Number,
    rules: [rule],
    cacheKey: String,
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    action: String,
    target: String,
    restoredFrom: Number,
    automation: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    intents: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    holds: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    exclusions: { type: [String], default: undefined }
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

module.exports = mongoose.model("UrlBlocklistSnapshot", schema);
