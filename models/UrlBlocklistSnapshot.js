const mongoose = require("mongoose");

const rule = new mongoose.Schema(
  { id: String, host: String, path: String, method: String, layers: [String], note: String, enabled: Boolean },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    _id: Number,
    rules: [rule],
    cacheKey: String,
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    action: String,
    target: String,
    restoredFrom: Number
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

module.exports = mongoose.model("UrlBlocklistSnapshot", schema);
