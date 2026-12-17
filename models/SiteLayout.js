/** Atomically versioned draft and publication; history migrates to SiteLayoutVersion. */
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: "site" },
    revision: { type: Number, default: 0 },
    draft: { type: mongoose.Schema.Types.Mixed, default: {} },
    published: { type: mongoose.Schema.Types.Mixed, default: {} },
    draftBy: mongoose.Schema.Types.ObjectId,
    reviewScopes: { type: [String], default: [] },
    publicationRevision: Number,
    activeTheme: { type: mongoose.Schema.Types.Mixed, default: null },
    history: { type: [mongoose.Schema.Types.Mixed], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
  },
  { minimize: false, timestamps: true, versionKey: false }
);
module.exports = mongoose.model("SiteLayout", schema);
