const mongoose = require("mongoose");
const node = new mongoose.Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    address: { type: String, default: "" },
    instanceId: { type: String, default: "" },
    slot: { type: String, enum: ["", "a", "b"], default: "" },
    notes: { type: String, default: "" }
  },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: "cluster" },
    revision: { type: Number, default: 0 },
    nodes: { type: [node], default: [] }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("LoadBalancerConfig", schema);
