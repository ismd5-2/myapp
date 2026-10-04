const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    credentialID: { type: String, required: true, unique: true, select: false },
    publicKey: { type: Buffer, required: true, select: false },
    counter: { type: Number, required: true, min: 0, select: false },
    // Unique slots make the account limit atomic even during concurrent enrollment.
    slot: { type: Number, required: true, min: 0, max: 9, select: false },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    rpID: { type: String, required: true },
    transports: { type: [String], default: [] },
    deviceType: { type: String, enum: ["singleDevice", "multiDevice"], required: true },
    backedUp: { type: Boolean, default: false },
    lastUsedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ user: 1, slot: 1 }, { unique: true });
module.exports = mongoose.model("Passkey", schema);
