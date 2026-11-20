const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    values: mongoose.Schema.Types.Mixed
  },
  { versionKey: false }
);
module.exports = mongoose.model("SupportSettings", schema);
