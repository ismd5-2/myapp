const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    revision: Number,
    theme: mongoose.Schema.Types.Mixed,
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    note: { type: String, default: "" },
    layout: { type: mongoose.Schema.Types.Mixed, required: true }
  },
  { minimize: false, timestamps: true, versionKey: false }
);
schema.index({ createdAt: -1 });
module.exports = mongoose.model("SiteLayoutVersion", schema);
