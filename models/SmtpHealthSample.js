const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    fingerprint: { type: String, required: true },
    source: { type: String, enum: ["probe", "send", "acknowledge"], required: true },
    status: { type: String, required: true },
    reason: String,
    startedAt: Date,
    checkedAt: { type: Date, required: true },
    latencyMs: Number,
    purgeAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ checkedAt: -1, _id: -1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("SmtpHealthSample", schema);
