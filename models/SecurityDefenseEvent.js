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
    group: { type: String, unique: true, sparse: true },
    occurrences: Number,
    lastSeenAt: Date,
    quarantineBatches: { type: mongoose.Schema.Types.Mixed, select: false },
    requestId: { type: String, maxlength: 100, index: true, sparse: true },
    requestIds: { type: [String], select: false, default: undefined },
    path: { type: String, default: "", maxlength: 500 },
    score: { type: Number, default: 0 },
    message: { type: String, default: "", maxlength: 500 },
    evidenceHoldUntil: { type: Date, default: null },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ createdAt: 1 });
schema.index({ level: 1, createdAt: -1 });

module.exports = mongoose.model("SecurityDefenseEvent", schema);
