const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    key: { type: mongoose.Schema.Types.ObjectId, ref: "ApiKey", required: true },
    bucket: { type: Date, required: true },
    requests: { type: Number, default: 0 },
    errorCount: { type: Number, default: 0 },
    limited: { type: Number, default: 0 },
    durationMs: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ key: 1, bucket: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("ApiUsageHour", schema);
