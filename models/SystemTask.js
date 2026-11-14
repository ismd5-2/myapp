const mongoose = require("mongoose");

const systemTaskSchema = new mongoose.Schema(
  {
    requestId: { type: String, default: "", maxlength: 100 },
    kind: { type: String, required: true, trim: true, maxlength: 60, index: true },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    status: {
      type: String,
      enum: ["running", "success", "failed"],
      default: "running",
      required: true,
      index: true
    },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    message: { type: String, default: "", maxlength: 500 },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    startedAt: { type: Date, default: Date.now, required: true, index: true },
    workerId: { type: String, default: "" },
    runToken: { type: String, default: "" },
    leaseUntil: { type: Date, default: null },
    finishedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

systemTaskSchema.index({ createdAt: -1 });
systemTaskSchema.index({ status: 1, createdAt: -1 });

systemTaskSchema.index({ status: 1, leaseUntil: 1 });

module.exports = mongoose.model("SystemTask", systemTaskSchema);
