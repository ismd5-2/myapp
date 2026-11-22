const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("IncidentGroup", schema);
