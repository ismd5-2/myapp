const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    layer: { type: String, enum: ["nginx", "cloudflare"], required: true },
    site: { type: String, required: true },
    target: String,
    owner: String,
    verified: { type: Number, default: null },
    desired: { type: Number, default: null },
    checkedAt: Date,
    retryAt: Date,
    state: String,
    error: String,
    taskId: String,
    observed: mongoose.Schema.Types.Mixed,
    pending: mongoose.Schema.Types.Mixed
  },
  { timestamps: true, versionKey: false }
);
schema.index({ site: 1, layer: 1 });
schema.index({ layer: 1, target: 1 });
module.exports = mongoose.model("UrlBlocklistDelivery", schema);
