const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    actor: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "User" },
    zone: { type: String, required: true },
    revision: { type: Number, required: true },
    action: { type: String, required: true },
    state: { type: String, default: "preview" },
    previewUntil: Date,
    expiresAt: Date,
    digest: String,
    before: [mongoose.Schema.Types.Mixed],
    desired: [mongoose.Schema.Types.Mixed],
    after: [mongoose.Schema.Types.Mixed],
    details: mongoose.Schema.Types.Mixed,
    progress: mongoose.Schema.Types.Mixed,
    error: String,
    jobId: String
  },
  { timestamps: true }
);
schema.index({ zone: 1, createdAt: -1, _id: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("CloudflareManagerOperation", schema);
