const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    evidence: { type: mongoose.Schema.Types.Mixed, required: true },
    findings: { type: [mongoose.Schema.Types.Mixed], default: [] },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 7 * 86400000), index: { expires: 0 } }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ owner: 1, createdAt: -1 });
module.exports = mongoose.model("AdminAssistantSnapshot", schema);
