/**
 * Trạng thái tiện ích theo từng tài khoản.
 * Admin vẫn bật/tắt addon ở cấp hệ thống; bản ghi này chỉ điều khiển việc user
 * đang sử dụng/hiển thị tiện ích trong menu truy cập nhanh của chính họ.
 */
const mongoose = require("mongoose");

const userAddonSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    addon: {
      type: String,
      required: true,
      trim: true,
      maxlength: 50
    },
    enabled: {
      type: Boolean,
      default: false
    },
    lastOpenedAt: {
      type: Date,
      default: null
    },
    pinned: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true, versionKey: false }
);

userAddonSchema.index({ user: 1, addon: 1 }, { unique: true });

module.exports = mongoose.model("UserAddon", userAddonSchema);
