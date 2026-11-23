const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    mutedUntil: { type: Date, default: null },
    muteReason: { type: String, default: "", maxlength: 300 },
    muteRevision: { type: Number, default: 0 }
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("IncidentGroup", schema);
