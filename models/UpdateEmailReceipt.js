const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    queuedAt: { type: Date, required: true }
  },
  { versionKey: false }
);

module.exports = mongoose.model("UpdateEmailReceipt", schema);
