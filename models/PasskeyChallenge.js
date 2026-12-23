const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["registration", "authentication", "reauthentication", "admin", "admin-action"],
      required: true
    },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    session: { type: mongoose.Schema.Types.ObjectId, ref: "AuthSession", default: null },
    challenge: { type: String, required: true, select: false },
    browserHash: { type: String, required: true, select: false },
    authState: { type: String, select: false },
    name: { type: String, maxlength: 100 },
    origin: { type: String, required: true },
    rpID: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("PasskeyChallenge", schema);
