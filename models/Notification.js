/**
 * Thông báo trong ứng dụng gửi tới một người dùng cụ thể.
 */
const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, default: "info", maxlength: 50 },
    category: {
      type: String,
      enum: ["security", "account", "system", "messages", "addons"],
      default: "system",
      index: true
    },
    visible: { type: Boolean, default: true, index: true },
    source: { type: String, enum: ["system", "user"], default: "system" },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    titleKey: { type: String, required: true, maxlength: 200 },
    messageKey: { type: String, required: true, maxlength: 200 },
    title: {
      type: String,
      default: "",
      validate: value => value.length <= require("../services/adminEditorPolicy").cap(160)
    },
    message: {
      type: String,
      default: "",
      validate: value => value.length <= require("../services/adminEditorPolicy").cap(2000)
    },
    params: { type: mongoose.Schema.Types.Mixed, default: {} },
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    journalScope: { type: String, enum: ["admin_role", "deployment_source", "credential_change", "restore_request"] },
    taskScope: { type: String, enum: ["backup", "update"] },
    dedupeKey: { type: String, maxlength: 200 },
    readAt: { type: Date, default: null, index: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ user: 1, createdAt: -1 });
schema.index({ user: 1, createdAt: 1, _id: 1 });
schema.index({ user: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } });
module.exports = mongoose.model("Notification", schema);
