const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    fingerprint: { type: String, required: true },
    status: { type: String, enum: ["running", "succeeded", "failed", "cancelled"], default: "running" },
    result: mongoose.Schema.Types.Mixed,
    errorCode: String,
    errorStatus: Number,
    expiresAt: { type: Date, default: () => new Date(Date.now() + 86400000), index: { expires: 0 } }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AdminAssistantRun", schema);
