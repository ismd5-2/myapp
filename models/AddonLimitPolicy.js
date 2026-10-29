const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    revision: { type: Number, default: 0 },
    standard: { type: mongoose.Schema.Types.Mixed, default: {} },
    admin: { type: mongoose.Schema.Types.Mixed, default: {} },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AddonLimitPolicy", schema);
