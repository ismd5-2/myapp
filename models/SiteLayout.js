/** One atomically versioned document: draft, published layout and bounded restore history. */
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: "site" },
    revision: { type: Number, default: 0 },
    draft: { type: mongoose.Schema.Types.Mixed, default: {} },
    published: { type: mongoose.Schema.Types.Mixed, default: {} },
    history: { type: [mongoose.Schema.Types.Mixed], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("SiteLayout", schema);
