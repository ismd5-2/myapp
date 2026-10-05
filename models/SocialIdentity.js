const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    provider: { type: String, enum: ["google", "facebook"], required: true },
    subject: { type: String, required: true, maxlength: 255, select: false }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ provider: 1, subject: 1 }, { unique: true });
schema.index({ user: 1, provider: 1 }, { unique: true });
module.exports = mongoose.model("SocialIdentity", schema);
