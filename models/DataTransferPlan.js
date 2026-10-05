const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    state: { type: String, enum: ["preview", "applying", "success", "failed"], default: "preview" },
    entries: { type: [mongoose.Schema.Types.Mixed], default: [], select: false },
    summary: { type: mongoose.Schema.Types.Mixed, default: {} },
    taskId: { type: String, default: "" },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ actor: 1, createdAt: -1 });
module.exports = mongoose.model("DataTransferPlan", schema);
