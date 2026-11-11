const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    incident: { type: mongoose.Schema.Types.ObjectId, ref: "Incident", required: true, index: true },
    episode: { type: Number, default: 1 },
    type: { type: String, required: true, maxlength: 80 },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 90 * 86400000), expires: 0 }
  },
  { versionKey: false }
);
schema.index({ incident: 1, createdAt: -1, _id: -1 });
module.exports = mongoose.model("IncidentEvent", schema);
