const mongoose = require("mongoose");

// The browser holds the random proof; MongoDB stores only its digest.
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, select: false },
    userAgent: { type: String, default: "", maxlength: 1000 },
    ip: { type: String, default: "", maxlength: 160 },
    verificationVersion: { type: Number, default: 0 },
    lastUsedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("AdminTrustedDevice", schema);
