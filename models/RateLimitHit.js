const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    count: { type: Number, default: 0 },
    resetAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("RateLimitHit", schema);
