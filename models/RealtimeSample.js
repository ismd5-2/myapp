const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  appId: String,
  at: { type: Date, expires: "31d" },
  boot: String,
  peak: Number,
  events: Number,
  deliveries: Number,
  inBytes: Number,
  outBytes: Number,
  counter: Object,
  signature: Number,
  quota: Number,
  invalid: Number,
  unavailable: Number,
  rejections: Number
});
schema.index({ appId: 1, at: -1, boot: 1 }, { unique: true });
module.exports = mongoose.model("RealtimeSample", schema);
