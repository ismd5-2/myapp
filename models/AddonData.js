/** Namespaced JSON storage; owner is selected by the host, never by uploaded request data. */
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    addon: { type: String, required: true, index: true },
    owner: { type: String, required: true },
    values: { type: mongoose.Schema.Types.Mixed, default: {} },
    revision: { type: Number, default: 0 }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AddonData", schema);
