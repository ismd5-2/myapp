const mongoose = require("mongoose");
module.exports = mongoose.model(
  "IncidentPolicy",
  new mongoose.Schema(
    {
      _id: String,
      paused: { type: Boolean, default: false },
      revision: { type: Number, default: 0 },
      rules: { type: Map, of: Boolean, default: {} },
      updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
    },
    { timestamps: true, versionKey: false }
  )
);
