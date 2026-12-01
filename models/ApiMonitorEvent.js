const mongoose = require("mongoose");

// Stored only when API monitoring history is enabled. Automatic bounded retention.
const schema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    requestId: { type: String, maxlength: 100 },
    traceId: { type: String, match: /^(?!0{32}$)[a-f0-9]{32}$/ },
    node: { type: String, maxlength: 80 },
    method: { type: String, maxlength: 12 },
    route: { type: String, maxlength: 220 },
    url: { type: String, maxlength: 2048 },
    statusCode: Number,
    success: Boolean,
    durationMs: Number,
    ip: { type: String, maxlength: 80 },
    actor: { id: String, name: String },
    source: { origin: String, agent: String },
    message: { type: String, maxlength: 240 },
    category: { type: String, maxlength: 40 },
    response: mongoose.Schema.Types.Mixed
  },
  { versionKey: false, minimize: true }
);
schema.index({ at: 1 }, { expireAfterSeconds: 7 * 86400 });
schema.index({ route: 1, at: -1 });
schema.index({ category: 1, _id: -1 });
schema.index({ method: 1, _id: -1 });
schema.index({ success: 1, _id: -1 });
schema.index({ traceId: 1, _id: -1 }, { partialFilterExpression: { traceId: { $exists: true } } });
module.exports = mongoose.model("ApiMonitorEvent", schema);
