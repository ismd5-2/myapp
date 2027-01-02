/**
 * Nhật ký kiểm toán các hành động quản trị (ai, làm gì, trên tài nguyên nào).
 */
const mongoose = require("mongoose");

const auditLogSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    actorSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    action: { type: String, required: true, trim: true, maxlength: 120, index: true },
    resource: { type: String, required: true, trim: true, maxlength: 80, index: true },
    target: { type: String, default: "", trim: true, maxlength: 240 },
    requestId: { type: String, default: "", trim: true, maxlength: 160 },
    ip: { type: String, default: "", trim: true, maxlength: 80 },
    deviceHints: { model: String, platformVersion: String },
    userAgent: { type: String, default: "", maxlength: 500 },
    before: { type: mongoose.Schema.Types.Mixed, default: null },
    after: { type: mongoose.Schema.Types.Mixed, default: null },
    changes: { type: [mongoose.Schema.Types.Mixed], default: [] },
    externalRef: { type: String, maxlength: 100, select: false },
    evidenceRevision: { type: Number, select: false },
    evidenceHoldUntil: { type: Date, select: false },
    metadata: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { timestamps: true, versionKey: false }
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ requestId: 1, _id: -1 });
auditLogSchema.index({ resource: 1, createdAt: -1 });
auditLogSchema.index({ "metadata.admissionId": 1, action: 1 });
auditLogSchema.index(
  { externalRef: 1 },
  { unique: true, partialFilterExpression: { externalRef: { $type: "string" } } }
);
auditLogSchema.index({ resource: 1, target: 1, _id: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });

module.exports = mongoose.model("AuditLog", auditLogSchema);
