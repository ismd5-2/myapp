const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    checkedAt: { type: Date, required: true },
    items: { type: [mongoose.Schema.Types.Mixed], default: [] }
  },
  { versionKey: false }
);
schema.index({ checkedAt: 1 }, { expireAfterSeconds: 86400 });
module.exports = mongoose.model("AddonNode", schema);
