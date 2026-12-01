const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    expiresAt: { type: Date, required: true },
    incidentId: String
  },
  { versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("OperationsAlertSlot", schema);
