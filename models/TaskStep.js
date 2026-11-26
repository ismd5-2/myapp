const mongoose = require("mongoose");

/** Per-step projection for multi-step workflows (TC2). */
const taskStepSchema = new mongoose.Schema(
  {
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: "SystemTask", required: true, index: true },
    stepKey: { type: String, required: true, maxlength: 120 },
    ordinal: { type: Number, default: 0 },
    titleKey: { type: String, default: "", maxlength: 120 },
    status: {
      type: String,
      enum: ["pending", "running", "success", "failed", "skipped", "blocked"],
      default: "pending",
      index: true
    },
    weight: { type: Number, default: null },
    progress: { type: Number, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: null },
    nativeRef: { type: String, default: "", maxlength: 200 },
    errorCode: { type: String, default: "", maxlength: 120 },
    attempt: { type: Number, default: 1 }
  },
  { timestamps: true, versionKey: false }
);

taskStepSchema.index({ taskId: 1, stepKey: 1, attempt: 1 }, { unique: true });
taskStepSchema.index({ taskId: 1, ordinal: 1 });

module.exports = mongoose.model("TaskStep", taskStepSchema);
