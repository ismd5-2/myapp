const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, required: true },
    encrypted: { type: String, required: true },
    version: { type: String, required: true },
    status: { type: String, enum: ["preview", "applied"], default: "preview" },
    result: mongoose.Schema.Types.Mixed,
    expiresAt: { type: Date, required: true },
    purgeAt: { type: Date, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("ConfigPlan", schema);
