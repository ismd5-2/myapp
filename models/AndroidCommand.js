const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    device: { type: mongoose.Schema.Types.ObjectId, ref: "AndroidDevice", required: true, index: true },
    requestId: { type: String, required: true, unique: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    session: { type: String, required: true },
    connectionId: { type: String, required: true },
    action: { type: String, required: true },
    digest: { type: String, required: true, select: false },
    state: { type: String, enum: ["prepared", "running", "succeeded", "failed", "unknown"], default: "prepared" },
    historyCleared: Boolean,
    errorCode: String,
    finishedAt: Date,
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("AndroidCommand", schema);
