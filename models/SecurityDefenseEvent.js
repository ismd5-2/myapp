const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    type: { type: String, required: true, index: true, trim: true, maxlength: 120 },
    level: {
      type: String,
      enum: ["info", "suspicious", "attack", "critical", "recovery"],
      default: "info",
      index: true
    },
    ip: { type: String, default: "", index: true, maxlength: 80 },
    path: { type: String, default: "", maxlength: 500 },
    score: { type: Number, default: 0 },
    message: { type: String, default: "", maxlength: 500 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86400 });
schema.index({ level: 1, createdAt: -1 });

module.exports = mongoose.model("SecurityDefenseEvent", schema);
