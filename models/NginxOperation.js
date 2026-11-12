const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    host: { type: String, required: true, maxlength: 80 },
    instance: { type: String, required: true, maxlength: 80 },
    action: { type: String, required: true, maxlength: 30 },
    sourceSha: { type: String, required: true },
    hostOperation: { type: String, required: true },
    status: {
      type: String,
      enum: ["preview", "queued", "running", "success", "failed", "unknown", "rolled_back"],
      default: "preview",
      index: true
    },
    taskId: { type: mongoose.Schema.Types.ObjectId },
    progress: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
    error: { type: String, maxlength: 120 },
    receipt: { type: mongoose.Schema.Types.Mixed, select: false },
    purgeAt: { type: Date, default: () => new Date(Date.now() + 90 * 86400000), index: { expires: 0 } }
  },
  { timestamps: true }
);
schema.index({ host: 1, _id: -1 });
module.exports = mongoose.model("NginxOperation", schema);
