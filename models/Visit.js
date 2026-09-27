const mongoose = require("mongoose");

const visitSchema = new mongoose.Schema(
  {
    visitorId: {
      type: String,
      index: true
    },

    sessionId: {
      type: String,
      index: true
    },

    ip: {
      type: String,
      trim: true
    },

    referer: {
      type: String,
      trim: true
    },

    path: {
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
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Visit", visitSchema);