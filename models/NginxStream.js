const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    host: String,
    instance: String,
    source: String,
    cursor: mongoose.Schema.Types.Mixed,
    peers: { type: Map, of: Number, default: {} },
    purgeAt: { type: Date, index: { expires: 0 } }
  },
  { timestamps: true }
);
module.exports = mongoose.model("NginxStream", schema);
