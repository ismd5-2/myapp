const mongoose = require("mongoose");

const coreEventSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, index: true, trim: true, maxlength: 140 },
    source: { type: String, default: "core", index: true, maxlength: 100 },
    webhookPending: { type: Boolean, default: false, index: true },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true, versionKey: false }
);

coreEventSchema.index({ createdAt: 1 });

module.exports = mongoose.model("CoreEvent", coreEventSchema);
