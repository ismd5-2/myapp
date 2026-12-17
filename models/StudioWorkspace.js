"use strict";
const mongoose = require("mongoose"),
  { Mixed, ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema(
  {
    _id: String,
    id: String,
    owner: ObjectId,
    name: String,
    revision: Number,
    theme: Mixed,
    baseRevision: Number,
    base: Mixed,
    draft: Mixed,
    proposed: { type: Boolean, default: false },
    comments: { type: [Mixed], default: [] }
  },
  { minimize: false, id: false, timestamps: true, versionKey: false }
);
schema.index({ owner: 1, id: 1, revision: -1 });
schema.index({ proposed: 1, updatedAt: -1 });
const presence = new mongoose.Schema(
  { _id: String, actor: ObjectId, name: String, slot: String, expiresAt: Date },
  { versionKey: false }
);
presence.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("StudioWorkspace", schema);
module.exports.Presence = mongoose.model("StudioPresence", presence);
