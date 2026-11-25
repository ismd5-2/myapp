const mongoose = require("mongoose");

const permissionRoleSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
      lowercase: true,
      trim: true,
      match: /^[a-z][a-z0-9_.-]{2,60}$/
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: "", trim: true, maxlength: 500 },
    grants: { type: [String], default: [] },
    builtIn: { type: Boolean, default: false },
    assignmentRevision: { type: Number, default: 0, select: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("PermissionRole", permissionRoleSchema);
