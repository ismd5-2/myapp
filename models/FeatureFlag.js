const mongoose = require("mongoose");

const featureFlagSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
      lowercase: true,
      trim: true,
      match: /^[a-z][a-z0-9_.-]{2,80}$/
    },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, default: "", trim: true, maxlength: 500 },
    enabled: { type: Boolean, default: false, index: true },
    rollout: { type: Number, min: 0, max: 100, default: 100 },
    roles: { type: [String], default: [] },
    users: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("FeatureFlag", featureFlagSchema);
