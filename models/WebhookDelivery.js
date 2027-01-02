const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    endpoint: { type: mongoose.Schema.Types.ObjectId, ref: "WebhookEndpoint", required: true, index: true },
    endpointName: { type: String, required: true },
    deliveryGeneration: { type: Number, default: 0 },
    dedupeKey: { type: String, required: true, unique: true },
    eventId: { type: String, required: true },
    event: { type: String, required: true, index: true },
    url: { type: String, required: true },
    body: { type: String, required: true },
    status: {
      type: String,
      enum: ["queued", "running", "retry", "delivered", "failed", "cancelled"],
      default: "queued",
      index: true
    },
    maxAttempts: { type: Number, default: 5 },
    timeoutSeconds: { type: Number, default: 10 },
    attempts: { type: Number, default: 0 },
    history: { type: [mongoose.Schema.Types.Mixed], default: [] },
    lastError: { type: String, default: "" },
    statusCode: { type: Number, default: 0 },
    durationMs: { type: Number, default: 0 },
    probeKey: String,
    sendAfter: Date,
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: "CoreJob", default: null },
    finishedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ endpoint: 1, createdAt: -1, _id: -1 });
schema.index({ createdAt: -1, _id: -1 });
schema.index({ status: 1, createdAt: -1, _id: -1 });
schema.index({ status: 1, jobId: 1 });
module.exports = mongoose.model("WebhookDelivery", schema);
