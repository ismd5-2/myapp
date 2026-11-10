const mongoose = require("mongoose");
module.exports = mongoose.model(
  "AdminAssistantPatch",
  new mongoose.Schema(
    {
      owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
      brief: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
      baseSha: { type: String, required: true },
      status: {
        type: String,
        enum: ["generating", "proposed", "running", "published", "branch_pushed", "failed", "unknown"],
        required: true
      },
      summary: String,
      provider: mongoose.Schema.Types.Mixed,
      usage: mongoose.Schema.Types.Mixed,
      files: [{ _id: false, path: String, beforeHash: String, before: String, content: String }],
      result: mongoose.Schema.Types.Mixed,
      expiresAt: { type: Date, default: () => new Date(Date.now() + 7 * 86400000), index: { expires: 0 } }
    },
    { timestamps: true, versionKey: false }
  )
);
