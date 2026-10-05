const mongoose = require("mongoose");
// Metadata only. Credentials stay in their existing Config / provider stores.
module.exports = mongoose.model(
  "CredentialCheck",
  new mongoose.Schema(
    {
      _id: { type: String },
      fingerprint: { type: String, required: true, select: false },
      status: { type: String, enum: ["valid", "invalid"], required: true },
      mode: { type: String, enum: ["local", "provider"], required: true },
      checkedAt: { type: Date, required: true }
    },
    { versionKey: false }
  )
);
