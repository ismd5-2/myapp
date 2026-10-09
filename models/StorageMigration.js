const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    kind: { type: String, enum: ["migration", "purge", "scan"], required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, default: "draft" },
    sourceVersion: String,
    source: mongoose.Schema.Types.Mixed,
    target: mongoose.Schema.Types.Mixed,
    manifestHash: String,
    files: { type: [mongoose.Schema.Types.Mixed], default: [] },
    verified: { type: Number, default: 0 },
    error: { type: String, default: "" },
    committedVersion: String,
    rollbackVersion: String
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("StorageMigration", schema);
