const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    repositoryId: { type: Number, required: true },
    sha: { type: String, required: true },
    runId: { type: String, required: true },
    attempt: { type: Number, required: true },
    sequence: { type: Number, default: 0 },
    checksText: { type: String, default: "" },
    browserText: { type: String, default: "" },
    phase: { type: String, default: "" },
    receivedAt: Date,
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ repositoryId: 1, sha: 1, runId: 1, attempt: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("SystemCiLive", schema);
