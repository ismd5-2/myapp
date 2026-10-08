const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    addon: { type: String, required: true },
    version: { type: String, required: true },
    contentDigest: { type: String, required: true },
    archive: { type: Buffer, required: true },
    createdAt: { type: Date, default: Date.now }
  },
  { versionKey: false }
);
module.exports = mongoose.model("AddonPackage", schema);
