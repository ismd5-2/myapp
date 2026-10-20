const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    cleared: Boolean,
    device: { type: mongoose.Schema.Types.ObjectId, ref: "AndroidDevice", required: true },
    eventId: { type: String, required: true },
    packageName: String,
    appName: String,
    postedAt: Number,
    ciphertext: { type: String, required: true, select: false },
    receivedAt: Date,
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ device: 1, eventId: 1 }, { unique: true });
schema.index({ device: 1, _id: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("AndroidNotification", schema);
