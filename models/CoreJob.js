const mongoose = require("mongoose");

const coreJobSchema = new mongoose.Schema(
  {
    dedupeKey: { type: String },
    requestId: { type: String, default: "", maxlength: 100 },
    name: { type: String, required: true, index: true, trim: true, maxlength: 120 },
    targetNode: { type: String, default: "", maxlength: 160 },
    targetInstance: { type: String, default: "", maxlength: 120 },
    sourceSha: { type: String, default: "", maxlength: 40 },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ["queued", "running", "retry", "completed", "failed", "cancelled"],
      default: "queued",
      index: true
    },
    priority: { type: Number, default: 0, index: true },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    runAt: { type: Date, default: Date.now, index: true },
    lockedAt: { type: Date, default: null },
    workerId: { type: String, default: "" },
    runToken: { type: String, default: "" },
    leaseUntil: { type: Date, default: null },
    lastError: { type: String, default: "", maxlength: 2000 },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    progress: { type: mongoose.Schema.Types.Mixed, default: undefined },
    finishedAt: { type: Date, default: null },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true, versionKey: false, minimize: false }
);

coreJobSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } });

coreJobSchema.index({ status: 1, runAt: 1, priority: -1, createdAt: 1 });

coreJobSchema.index({ status: 1, leaseUntil: 1 });
coreJobSchema.index({ targetNode: 1, targetInstance: 1, status: 1, runAt: 1 });
// API2 filtered cursor pages; avoid scanning unrelated job states.
coreJobSchema.index({ status: 1, _id: -1 });
coreJobSchema.index({ name: 1, _id: -1 });

module.exports = mongoose.model("CoreJob", coreJobSchema);
