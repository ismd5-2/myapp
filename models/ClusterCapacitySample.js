const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    instanceId: { type: String, required: true },
    bucket: { type: Date, required: true },
    measuredAt: { type: Date, required: true },
    summary: { type: mongoose.Schema.Types.Mixed, required: true }
  },
  { versionKey: false }
);
schema.index({ instanceId: 1, bucket: 1 }, { unique: true });
schema.index({ measuredAt: 1 }, { expireAfterSeconds: 30 * 86400 });
module.exports = mongoose.model("ClusterCapacitySample", schema);
