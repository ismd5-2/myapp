const mongoose = require("mongoose");

const visitorSchema = new mongoose.Schema(
  {
    visitorId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },

    ip: {
      type: String,
      trim: true
    },

    userAgent: {
      type: String,
      trim: true
    },

    browser: {
      type: String,
      default: "Other"
    },

    os: {
      type: String,
      default: "Other"
    },

    device: {
      type: String,
      enum: [
        "Desktop",
        "Mobile",
        "Tablet",
        "Other"
      ],
      default: "Other"
    },

    language: {
      type: String,
      trim: true
    },

    firstSeen: {
      type: Date,
      default: Date.now
    },

    lastSeen: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Visitor", visitorSchema);