const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, required: true },
    kind: { type: String, required: true },
    target: { type: String, required: true },
    revision: mongoose.Schema.Types.Mixed,
    digest: { type: String, required: true },
    usedAt: Date,
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ owner: 1, kind: 1 });
module.exports = mongoose.model("AdminOperationPreview", schema);
