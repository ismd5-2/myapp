const mongoose = require("mongoose");

const coreMigrationSchema = new mongoose.Schema(
  {
    migrationId: { type: String, required: true, unique: true, index: true, maxlength: 160 },
    description: { type: String, default: "", maxlength: 500 },
    checksum: { type: String, required: true, maxlength: 128 },
    status: { type: String, enum: ["running", "applied", "failed", "interrupted"], required: true, index: true },
    direction: { type: String, enum: ["up", "down"], default: "up" },
    compatibility: { type: String, default: "unknown" },
    workerId: { type: String, default: "" },
    runToken: { type: String, default: "" },
    leaseUntil: { type: Date, default: null },
    executionMs: { type: Number, default: 0 },
    error: { type: String, default: "", maxlength: 3000 },
    appliedAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);

coreMigrationSchema.index({ status: 1, leaseUntil: 1 });

module.exports = mongoose.model("CoreMigration", coreMigrationSchema);
