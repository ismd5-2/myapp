const mongoose = require("mongoose");

const TYPES = [
  "login",
  "logout",
  "profile_updated",
  "avatar_updated",
  "email_changed",
  "sessions_revoked",
  "api_key_created",
  "api_key_updated",
  "api_key_rotated",
  "api_key_revoked",
  "password_changed",
  "security_settings_changed",
  "two_factor_enabled",
  "two_factor_disabled",
  "passkey_added",
  "passkey_renamed",
  "passkey_removed",
  "login_approved",
  "login_rejected",
  "session_revoked"
];

const userActivitySchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, enum: TYPES, required: true, index: true },
    source: { type: String, enum: ["self", "system", "admin"], default: "self" },
    requestId: { type: String, default: "", maxlength: 100 },
    ip: { type: String, default: "", maxlength: 160 },
    deviceHints: { model: String, platformVersion: String },
    userAgent: { type: String, default: "", maxlength: 1000 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true, versionKey: false }
);

userActivitySchema.index({ user: 1, _id: -1 });
userActivitySchema.index({ createdAt: 1 });

module.exports = mongoose.model("UserActivity", userActivitySchema);
module.exports.TYPES = TYPES;
