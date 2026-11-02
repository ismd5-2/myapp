const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    operation: { type: mongoose.Schema.Types.ObjectId, ref: "VpsOperation", required: true },
    sequence: Number,
    at: { type: Date, default: Date.now },
    step: String,
    code: String,
    level: { type: String, enum: ["info", "warning", "error"], default: "info" },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
  },
  { versionKey: false }
);
schema.index({ operation: 1, sequence: 1 }, { unique: true });
module.exports = mongoose.model("VpsEvent", schema);
