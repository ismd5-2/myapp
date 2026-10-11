const mongoose = require("mongoose");
const { ids } = require("../services/adminAssistantCatalog");
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    action: { type: String, enum: ids, required: true },
    status: { type: String, enum: ["prepared", "running", "succeeded", "failed", "unknown"], default: "prepared" },
    preview: mongoose.Schema.Types.Mixed,
    result: mongoose.Schema.Types.Mixed,
    expiresAt: { type: Date, required: true },
    startedAt: Date,
    finishedAt: Date,
    retainUntil: { type: Date, default: () => new Date(Date.now() + 30 * 86400000), index: { expires: 0 } }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ owner: 1, createdAt: -1 });
module.exports = mongoose.model("AdminAssistantAction", schema);
