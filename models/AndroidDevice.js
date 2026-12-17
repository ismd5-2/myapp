const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 120 },
    tokenHash: { type: String, required: true, select: false },
    revokedAt: { type: Date, default: null },
    lastSeen: Date,
    model: { type: String, default: "", maxlength: 120 },
    androidSdk: Number,
    busy: { type: String, default: null },
    connectionId: { type: String, default: null },
    mikaRun: String,
    controller: { type: String, default: null },
    controllerUntil: Date,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AndroidDevice", schema);
