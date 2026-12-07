const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    name: { type: String, required: true },
    revision: { type: Number, required: true },
    readToken: { type: String, select: false },
    dnsToken: { type: String, select: false },
    cacheToken: { type: String, select: false },
    dnsEnabled: { type: Boolean, default: false },
    cacheEnabled: { type: Boolean, default: false },
    metadata: mongoose.Schema.Types.Mixed
  },
  { timestamps: true }
);

module.exports = mongoose.model("CloudflareManagerZone", schema);
