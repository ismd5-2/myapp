const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    source: {
      issueUrl: { type: String, maxlength: 150 },
      title: { type: String, required: true, maxlength: 200 },
      kind: { type: String, enum: ["bug", "enhancement"], required: true },
      description: { type: String, required: true, maxlength: 8000 },
      expected: { type: String, maxlength: 2000 },
      actual: { type: String, maxlength: 2000 }
    },
    baseline: { type: mongoose.Schema.Types.Mixed, required: true },
    workflow: { type: [String], required: true },
    mode: { type: String, enum: ["manual_template"], default: "manual_template" },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 86400000), index: { expires: 0 } }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ owner: 1, createdAt: -1 });
module.exports = mongoose.model("AdminAssistantBrief", schema);
