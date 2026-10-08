const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    owner: String,
    kind: String,
    expiresAt: Date,
    status: String,
    lastSlot: Number,
    workerId: String,
    runToken: String,
    leaseUntil: Date
  },
  { versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("OperationLock", schema);
