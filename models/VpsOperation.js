const mongoose = require("mongoose");
const step = new mongoose.Schema(
  {
    id: String,
    weight: Number,
    state: { type: String, default: "pending" },
    startedAt: Date,
    finishedAt: Date,
    durationMs: Number,
    code: String,
    measurement: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    node: { type: mongoose.Schema.Types.ObjectId, ref: "VpsNode", default: null },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    action: {
      type: String,
      enum: ["add", "rebuild", "remove", "inspect", "drain", "resume", "rollout"],
      required: true
    },
    requestKey: { type: String, required: true, unique: true },
    state: {
      type: String,
      enum: ["queued", "running", "blocked", "succeeded", "failed", "cancelled", "cleanup_pending"],
      default: "queued"
    },
    planVersion: { type: Number, default: 1 },
    steps: { type: [step], default: [] },
    currentStep: { type: String, default: "" },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    sequence: { type: Number, default: 0 },
    attempt: { type: Number, default: 0 },
    input: { type: mongoose.Schema.Types.Mixed, default: {} },
    error: { type: mongoose.Schema.Types.Mixed, default: null },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    cancelRequested: { type: Boolean, default: false },
    startedAt: Date,
    finishedAt: Date,
    nextAttemptAt: Date,
    workerId: { type: String, default: "" },
    leaseUntil: Date,
    expiresAt: { type: Date, default: null, index: { expires: 0 } }
  },
  { timestamps: true, versionKey: false }
);
schema.index(
  { node: 1 },
  { unique: true, partialFilterExpression: { node: { $type: "objectId" }, state: { $in: ["queued", "running"] } } }
);
schema.index({ state: 1, nextAttemptAt: 1, _id: 1 });
schema.index({ node: 1, _id: -1 });
module.exports = mongoose.model("VpsOperation", schema);
