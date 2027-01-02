const mongoose = require("mongoose");

const incidentSchema = new mongoose.Schema(
  {
    fingerprint: { type: String, required: true, unique: true, index: true, maxlength: 128 },
    title: { type: String, required: true, maxlength: 300 },
    severity: { type: String, enum: ["warning", "error", "critical"], default: "error", index: true },
    status: {
      type: String,
      enum: ["open", "investigating", "mitigating", "monitoring", "resolved", "ignored"],
      default: "open",
      index: true
    },
    count: { type: Number, default: 0 },
    firstSeenAt: { type: Date, default: Date.now, index: true },
    lastSeenAt: { type: Date, default: Date.now, index: true },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    episode: { type: Number, default: 1 },
    reopenedAt: { type: Date, default: null },
    module: { type: String, default: "", index: true, maxlength: 100 },
    code: { type: String, default: "", index: true, maxlength: 100 },
    host: { type: String, default: "", index: true, maxlength: 100 },
    releaseSha: { type: String, default: "", maxlength: 40 },
    sample: { type: mongoose.Schema.Types.Mixed, default: {} },
    normalizedGroup: { type: String, default: "", index: true, maxlength: 64 },
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    dueAt: { type: Date, default: null, index: true },
    acknowledgement: { episode: Number, at: Date, actor: mongoose.Schema.Types.ObjectId, receipt: String },
    assignmentRevision: { type: Number, default: 0 }
  },
  { timestamps: true, versionKey: false }
);

incidentSchema.index({ status: 1, severity: 1, lastSeenAt: -1 });

module.exports = mongoose.model("Incident", incidentSchema);
