/** Private file bytes live in MongoDB, never under a publicly served directory. */
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, maxlength: 180 },
    folder: { type: String, default: "", maxlength: 500 },
    kind: { type: String, enum: ["file", "folder"], default: "file" },
    bytes: { type: Number, default: 0 },
    data: { type: Buffer, select: false }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ owner: 1, folder: 1, name: 1 }, { unique: true });
module.exports = mongoose.model("ManagedFile", schema);
