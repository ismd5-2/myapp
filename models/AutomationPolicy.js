const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    ruleId: String,
    version: { type: Number, default: 1 },
    targetNode: String,
    enabled: { type: Boolean, default: false },
    paused: { type: Boolean, default: false },
    revision: { type: Number, default: 1 },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    intervalMinutes: { type: Number, default: 1440 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ ruleId: 1, targetNode: 1 }, { unique: true });
module.exports = mongoose.model("AutomationPolicy", schema);
