const mongoose = require("mongoose");
const { Schema } = mongoose;
const schema = new Schema(
  {
    _id: { type: String, required: true },
    purpose: { type: String, enum: ["verify", "follow", "session"], required: true },
    consumedAt: Date,
    email: { type: String, required: true },
    ticket: Schema.Types.ObjectId,
    request: Schema.Types.ObjectId,
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("SupportAccess", schema);
