const mongoose = require("mongoose");
module.exports = mongoose.model(
  "RealtimePolicy",
  new mongoose.Schema(
    {
      _id: String,
      revision: { type: Number, default: 1 },
      enabled: { type: Boolean, default: false },
      apps: { type: Number, default: 3, min: 1, max: 20 }
    },
    { timestamps: true }
  )
);
