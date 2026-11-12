const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, default: null },
    days: Number,
    revision: String,
    before: Date,
    expiresAt: Date,
    status: {
      type: String,
      enum: ["preview", "queued", "running", "success", "partial", "failed"],
      default: "preview"
    },
    purgeAt: { type: Date, default: () => new Date(Date.now() + 90 * 86400000) },
    taskId: { type: String, default: "" },
    result: mongoose.Schema.Types.Mixed
  },
  { timestamps: true }
);
schema.index({ actor: 1, createdAt: -1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("RetentionRun", schema);
