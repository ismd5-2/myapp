const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: "site" },
    revision: { type: Number, default: 0 },
    publishedRevision: { type: Number, default: 0 },
    draft: { type: mongoose.Schema.Types.Mixed, required: true },
    published: { type: mongoose.Schema.Types.Mixed, required: true },
    publishedAt: Date,
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    history: { type: [mongoose.Schema.Types.Mixed], default: [] },
    receipts: { type: [mongoose.Schema.Types.Mixed], default: [] }
  },
  { timestamps: true, versionKey: false, minimize: false }
);
module.exports = mongoose.model("SiteSeo", schema);
