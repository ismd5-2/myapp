const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    owner: String,
    leaseUntil: Date,
    breaches: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { versionKey: false }
);
module.exports = mongoose.model("ClusterCapacityCoordinator", schema);
