const mongoose = require("mongoose");

/**
 * Unified Task Center v2.0 — SystemTask projection (TC2).
 *
 * Backward compatible: legacy fields (kind/title/status/progress/message/actor/
 * metadata/requestId/workerId/runToken/leaseUntil/startedAt/finishedAt) are kept.
 * New fields are additive/nullable. Status enum is extended from
 * [running, success, failed] to the 16-state UTC machine; old values remain valid.
 * See services/tasks/stateMachine.js for transition rules.
 */
const UTC_STATUSES = [
  "scheduled",
  "queued",
  "running",
  "waiting",
  "blocked",
  "retrying",
  "rolling_back",
  "success",
  "partial_success",
  "rolled_back",
  "failed",
  "timed_out",
  "interrupted",
  "cancelled",
  "unknown",
  "skipped"
];

const systemTaskSchema = new mongoose.Schema(
  {
    requestId: { type: String, default: "", maxlength: 100 },
    kind: { type: String, required: true, trim: true, maxlength: 80, index: true },
    category: { type: String, default: "", maxlength: 40, index: true },
    titleKey: { type: String, default: "", maxlength: 120 },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    titleParams: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: UTC_STATUSES,
      default: "running",
      required: true,
      index: true
    },
    nativeStatus: { type: String, default: "", maxlength: 80 },
    outcome: { type: String, default: "", maxlength: 80 },
    isTerminal: { type: Boolean, default: false, index: true },
    source: { type: String, default: "", maxlength: 40, index: true },
    sourceNamespace: { type: String, default: "", maxlength: 120 },
    sourceId: { type: String, default: "", maxlength: 200 },
    sourceVersion: { type: Number, default: 0 },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    initiatorType: { type: String, default: "", maxlength: 40 },
    resourceType: { type: String, default: "", maxlength: 60 },
    resourceId: { type: String, default: "", maxlength: 200 },
    resourceScope: { type: String, default: "", maxlength: 120 },
    parentTaskId: { type: mongoose.Schema.Types.ObjectId, ref: "SystemTask", default: null, index: true },
    correlationId: { type: String, default: "", maxlength: 120, index: true },
    dependencyIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    nodeId: { type: String, default: "", maxlength: 160, index: true },
    workerId: { type: String, default: "" },
    engine: { type: String, default: "", maxlength: 60 },
    riskLevel: { type: String, enum: ["low", "medium", "high", "critical"], default: "low", index: true },
    priority: { type: Number, default: 0 },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    progressMode: { type: String, enum: ["determinate", "indeterminate"], default: "determinate" },
    progressCompleted: { type: Number, default: null },
    progressTotal: { type: Number, default: null },
    progressUnit: { type: String, default: "", maxlength: 40 },
    stage: { type: String, default: "", maxlength: 120 },
    message: { type: String, default: "", maxlength: 500 },
    messageKey: { type: String, default: "", maxlength: 120 },
    errorCode: { type: String, default: "", maxlength: 120, index: true },
    errorMessage: { type: String, default: "", maxlength: 1000 },
    blockedReason: { type: String, default: "", maxlength: 500 },
    retryable: { type: Boolean, default: false },
    attempt: { type: Number, default: 1 },
    maxAttempts: { type: Number, default: 1 },
    nextRetryAt: { type: Date, default: null },
    capabilities: { type: mongoose.Schema.Types.Mixed, default: {} },
    queuedAt: { type: Date, default: null },
    scheduledAt: { type: Date, default: null },
    startedAt: { type: Date, default: Date.now, index: true },
    finishedAt: { type: Date, default: null },
    heartbeatAt: { type: Date, default: null },
    runToken: { type: String, default: "" },
    leaseUntil: { type: Date, default: null },
    version: { type: Number, default: 1 },
    lastSourceSeq: { type: Number, default: 0 },
    lastReconciledAt: { type: Date, default: null },
    lastSeenAt: { type: Date, default: null },
    githubRerunWatchUntil: { type: Date, default: null },
    githubRerunSuperseded: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
    erasedAt: { type: Date, default: null },
    nativeRetryAdmittedAt: { type: Date, default: null },
    cancelRequestedAt: { type: Date, default: null },
    stale: { type: Boolean, default: false },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    archivedAt: { type: Date, default: null },
    retentionClass: { type: String, default: "", maxlength: 40 },
    protectedUntil: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

systemTaskSchema.index({ createdAt: -1 });
systemTaskSchema.index({ status: 1, createdAt: -1 });
systemTaskSchema.index({ status: 1, leaseUntil: 1 });
systemTaskSchema.index({ status: 1, updatedAt: -1, _id: -1 });
systemTaskSchema.index({ category: 1, createdAt: -1, _id: -1 });
systemTaskSchema.index({ nodeId: 1, status: 1, updatedAt: -1 });
systemTaskSchema.index({ parentTaskId: 1, createdAt: 1 });
systemTaskSchema.index({ correlationId: 1, createdAt: 1 });
systemTaskSchema.index({ archivedAt: 1, finishedAt: 1 });
systemTaskSchema.index({ erasedAt: 1, deletedAt: 1 }, { partialFilterExpression: { deletedAt: { $type: "date" } } });
systemTaskSchema.index(
  { sourceNamespace: 1, sourceId: 1 },
  { unique: true, partialFilterExpression: { sourceId: { $gt: "" } } }
);

module.exports = mongoose.model("SystemTask", systemTaskSchema);
module.exports.UTC_STATUSES = UTC_STATUSES;
