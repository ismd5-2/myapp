const mongoose = require("mongoose");

/** Append-only timeline events for Unified Task Center (TC2). */
const taskEventSchema = new mongoose.Schema(
  {
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: "SystemTask", required: true, index: true },
    seq: { type: Number, required: true },
    sourceEventId: { type: String, default: "", maxlength: 200 },
    sourceNamespace: { type: String, default: "", maxlength: 120 },
    type: { type: String, required: true, maxlength: 60, index: true },
    level: { type: String, enum: ["debug", "info", "warn", "error"], default: "info" },
    messageKey: { type: String, default: "", maxlength: 120 },
    safeParams: { type: mongoose.Schema.Types.Mixed, default: {} },
    safeMessage: { type: String, default: "", maxlength: 1000 },
    stage: { type: String, default: "", maxlength: 120 },
    previousStatus: { type: String, default: "", maxlength: 40 },
    nextStatus: { type: String, default: "", maxlength: 40 },
    occurredAt: { type: Date, default: Date.now, index: true },
    receivedAt: { type: Date, default: Date.now },
    actorRef: { type: String, default: "", maxlength: 120 },
    nodeRef: { type: String, default: "", maxlength: 160 },
    metadataSafe: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: false, versionKey: false }
);

taskEventSchema.index({ taskId: 1, seq: 1 }, { unique: true });
taskEventSchema.index({ taskId: 1, occurredAt: 1, _id: 1 });
taskEventSchema.index(
  { sourceNamespace: 1, sourceEventId: 1 },
  { unique: true, partialFilterExpression: { sourceEventId: { $gt: "" } } }
);

module.exports = mongoose.model("TaskEvent", taskEventSchema);
