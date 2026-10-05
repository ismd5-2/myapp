const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    bucket: { type: Date, required: true, unique: true },
    measuredAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    totals: { type: mongoose.Schema.Types.Mixed, required: true },
    collections: { type: [mongoose.Schema.Types.Mixed], default: [] }
  },
  { versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("DatabaseHealthSample", schema);
