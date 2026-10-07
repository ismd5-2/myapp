const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: { type: String },
    addon: { type: String, required: true, index: true },
    version: { type: String, required: true },
    archiveDigest: { type: String, default: "" },
    allowNative: { type: Boolean, default: false },
    label: { type: String, default: "", maxlength: 160 },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    approvedAt: { type: Date, default: Date.now },
    revokedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ addon: 1, version: 1 });
module.exports = mongoose.model("AddonTrust", schema);
