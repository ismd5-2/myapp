const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    nodeId: { type: String, required: true },
    host: String,
    role: String,
    environment: String,
    sourceSha: String,
    coreVersion: String,
    revision: Number,
    draining: Boolean,
    backupOwner: Boolean,
    queue: mongoose.Schema.Types.Mixed,
    cache: mongoose.Schema.Types.Mixed,
    defenseRevision: Number,
    defenseObserved: mongoose.Schema.Types.Mixed,
    urlBlocklist: mongoose.Schema.Types.Mixed,
    lastSeenAt: Date,
    purgeAt: Date
  },
  { timestamps: true, versionKey: false }
);
schema.index({ nodeId: 1, lastSeenAt: -1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("ManagementNode", schema);
