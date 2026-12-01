const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    checkedAt: { type: Date, required: true },
    result: { type: mongoose.Schema.Types.Mixed, required: true }
  },
  { versionKey: false }
);
schema.index({ checkedAt: 1 }, { expireAfterSeconds: 30 * 86400 });
module.exports = mongoose.model("OperationsCheck", schema);
