const mongoose = require("mongoose");

const coreMigrationSchema = new mongoose.Schema(
  {
    migrationId: { type: String, required: true, unique: true, index: true, maxlength: 160 },
    description: { type: String, default: "", maxlength: 500 },
    checksum: { type: String, required: true, maxlength: 128 },
    status: { type: String, enum: ["applied", "failed"], required: true, index: true },
    executionMs: { type: Number, default: 0 },
    error: { type: String, default: "", maxlength: 3000 },
    appliedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("CoreMigration", coreMigrationSchema);
