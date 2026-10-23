const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    action: { type: String, enum: ["start", "stop", "restart"], required: true },
    status: { type: String, enum: ["prepared", "running", "succeeded", "failed", "unknown"], default: "prepared" },
    preview: { type: mongoose.Schema.Types.Mixed, required: true },
    result: mongoose.Schema.Types.Mixed,
    releaseSha: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    startedAt: Date,
    finishedAt: Date,
    retainUntil: { type: Date, default: () => new Date(Date.now() + 30 * 86400000), index: { expires: 0 } }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ owner: 1, createdAt: -1 });
schema.index({ owner: 1, _id: -1 });
module.exports = mongoose.model("DockerOperation", schema);
