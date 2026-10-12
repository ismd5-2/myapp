const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String },
    required: { type: Boolean, default: false },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceProduct", required: true }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("CommerceAddonPolicy", schema);
