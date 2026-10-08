const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    measuredAt: { type: Date, required: true },
    summary: { type: mongoose.Schema.Types.Mixed, required: true }
  },
  { versionKey: false }
);
schema.index({ measuredAt: 1 }, { expireAfterSeconds: 86400 });
module.exports = mongoose.model("ClusterCapacityNode", schema);
