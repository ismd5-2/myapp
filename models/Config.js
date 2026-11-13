/**
 * Cấu hình động dạng key-value. `public: true` nghĩa là được phát ra qua
 * GET /api/system/config cho cả khách chưa đăng nhập (xem services/config.js).
 */
const mongoose = require("mongoose");

const configSchema = new mongoose.Schema(
  {
    revision: { type: Number, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true
    },

    value: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },

    type: {
      type: String,
      enum: ["string", "number", "boolean", "array", "object", "null"],
      default: "string"
    },

    description: {
      type: String,
      default: "",
      trim: true
    },

    public: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Config", configSchema);
