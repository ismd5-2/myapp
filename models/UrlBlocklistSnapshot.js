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
    reason: String,
    matchType: { type: String, enum: ["exact", "prefix", "wildcard", "regex"] },
    caseSensitive: Boolean,
    expiresAt: Date,
    expiredAt: Date,
    expiredRevision: Number,
    expiredTargets: { type: [mongoose.Schema.Types.Mixed], default: undefined }
  },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    _id: Number,
    rules: [rule],
    cacheKey: String,
    schemaVersion: { type: Number, enum: [2] },
    capacity: { type: mongoose.Schema.Types.Mixed, default: undefined },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    action: String,
    target: String,
    restoredFrom: Number,
    pinnedAt: Date,
    automation: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    intents: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    holds: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    exclusions: { type: [String], default: undefined },
    whitelist: { type: [mongoose.Schema.Types.Mixed], default: undefined }
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

module.exports = mongoose.model("UrlBlocklistSnapshot", schema);
