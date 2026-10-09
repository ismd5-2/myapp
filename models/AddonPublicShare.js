/** Public read-only addon shares. The share owner is fixed by the authenticated host call. */
const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: String,
    addon: { type: String, required: true, index: true },
    slug: { type: String, required: true },
    owner: { type: String, required: true, index: true },
    key: { type: String, required: true },
    passwordHash: { type: String, default: "" },
    allowEdit: { type: Boolean, default: false },
    expiresAt: { type: Date, default: null },
    data: { type: mongoose.Schema.Types.Mixed, required: true }
  },
  { timestamps: true, versionKey: false }
);

schema.index({ addon: 1, slug: 1 }, { unique: true });

module.exports = mongoose.model("AddonPublicShare", schema);
