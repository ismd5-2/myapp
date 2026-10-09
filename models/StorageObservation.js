const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    version: String,
    url: String,
    hash: String,
    firstSeenAt: Date,
    lastSeenAt: Date,
    observations: Number
  },
  { versionKey: false }
);
schema.index({ lastSeenAt: 1 }, { expireAfterSeconds: 30 * 86400 });
module.exports = mongoose.model("StorageObservation", schema);
