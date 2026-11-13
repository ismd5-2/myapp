const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    to: { type: String, required: true },
    subject: String,
    kind: String,
    priority: { type: Number, default: 0 },
    batchParent: { type: mongoose.Schema.Types.ObjectId, default: null },
    recipientUser: mongoose.Schema.Types.ObjectId,
    requestKey: { type: String, select: false },
    batch: {
      type: new mongoose.Schema(
        {
          mode: String,
          userIds: [mongoose.Schema.Types.ObjectId],
          snapshotAt: Date,
          upperBound: mongoose.Schema.Types.ObjectId,
          cursor: mongoose.Schema.Types.ObjectId,
          total: Number,
          contentHash: String,
          actor: mongoose.Schema.Types.ObjectId,
          prepared: Boolean,
          cancelled: Boolean
        },
        { _id: false }
      ),
      default: undefined
    },
    payload: { type: String, required: true, select: false },
    status: {
      type: String,
      enum: [
        "pending",
        "running",
        "sent",
        "failed",
        "cancelled",
        "expired",
        "batch",
        "batch_preparing",
        "batch_pending",
        "batch_running",
        "unknown",
        "batch_unknown",
        "batch_failed"
      ],
      default: "pending"
    },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    leaseOwner: String,
    leaseUntil: Date,
    lastError: String,
    sentAt: Date,
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ status: 1, priority: 1, nextAttemptAt: 1 });
schema.index({ requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: "string" } } });
schema.index(
  { batchParent: 1, recipientUser: 1 },
  { unique: true, partialFilterExpression: { batchParent: { $type: "objectId" } } }
);
schema.index({ batchParent: 1, _id: -1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("EmailOutbox", schema);
