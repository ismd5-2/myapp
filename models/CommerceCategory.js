const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, maxlength: 60 },
    name: { type: String, required: true, maxlength: 160 },
    description: { type: String, default: "", maxlength: 500 },
    revision: { type: Number, default: 1 },
    assignmentRevision: { type: Number, default: 0, select: false }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("CommerceCategory", schema);
