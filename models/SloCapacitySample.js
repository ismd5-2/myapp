const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    bucket: { type: Date, required: true, unique: true },
    measuredAt: { type: Date, required: true, index: true },
    summary: { type: mongoose.Schema.Types.Mixed, required: true }
  },
  { versionKey: false }
);

schema.index({ measuredAt: -1 });
module.exports = mongoose.model("SloCapacitySample", schema);
