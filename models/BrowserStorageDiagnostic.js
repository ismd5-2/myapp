const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    slot: { type: Number, required: true, min: 0, max: 19 },
    label: { type: String, maxlength: 80 },
    purpose: { type: String, required: true, maxlength: 240 },
    origin: { type: String, required: true },
    metadata: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
  },
  { timestamps: true }
);
schema.index({ owner: 1, slot: 1 }, { unique: true });
module.exports = mongoose.model("BrowserStorageDiagnostic", schema);
