const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    tool: { type: String, required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: {
      type: String,
      enum: ["preview", "queued", "running", "success", "partial", "failed", "unknown"],
      default: "preview"
    },
    actorName: { type: String, default: "", maxlength: 160 },
    sourceSha: String,
    digest: String,
    plan: { type: mongoose.Schema.Types.Mixed, default: {} },
    before: { type: mongoose.Schema.Types.Mixed, default: {} },
    after: { type: mongoose.Schema.Types.Mixed, default: {} },
    result: { type: mongoose.Schema.Types.Mixed, default: {} },
    taskId: { type: String, default: "" },
    stage: { type: String, default: "preview" },
    progress: { type: Number, default: 0 },
    events: { type: [mongoose.Schema.Types.Mixed], default: [] },
    error: { type: String, default: "", maxlength: 500 },
    startedAt: Date,
    finishedAt: Date,
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, default: () => new Date(Date.now() + 90 * 86400000) }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ createdAt: -1, _id: -1 });
schema.index({ status: 1, updatedAt: 1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("RepairRun", schema);
