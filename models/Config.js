const mongoose = require("mongoose");

const configSchema = new mongoose.Schema(
  {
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
      enum: [
        "string",
        "number",
        "boolean",
        "array",
        "object",
        "null"
      ],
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

module.exports = mongoose.model(
  "Config",
  configSchema
);