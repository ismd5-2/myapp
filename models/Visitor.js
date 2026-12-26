/**
 * Khách truy cập duy nhất, tổng hợp theo visitor_id.
 */
const mongoose = require("mongoose");

const clientSchema = new mongoose.Schema(
  {
    screenWidth: Number,
    screenHeight: Number,
    viewportWidth: Number,
    viewportHeight: Number,
    pixelRatio: Number,
    colorDepth: Number,
    timezone: String,
    timezoneOffset: Number,
    platform: String,
    platformVersion: String,
    model: String,
    vendor: String,
    cookieEnabled: Boolean,
    online: Boolean,
    touchPoints: Number,
    hardwareConcurrency: Number,
    deviceMemory: Number,
    connection: {
      effectiveType: String,
      downlink: Number,
      rtt: Number,
      saveData: Boolean
    }
  },
  { _id: false }
);

const visitorSchema = new mongoose.Schema(
  {
    visitorId: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true, default: null },
    lastSource: { type: mongoose.Schema.Types.Mixed, default: null },
    knownUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    lastVisitAt: { type: Date, default: null },
    ip: { type: String, trim: true, index: true },
    userAgent: { type: String, trim: true },
    browser: { type: String, default: "Other" },
    browserVersion: { type: String, default: "" },
    os: { type: String, default: "Other" },
    osVersion: { type: String, default: "" },
    device: { type: String, enum: ["Desktop", "Mobile", "Tablet", "Other"], default: "Other" },
    isBot: { type: Boolean, default: false },
    language: { type: String, trim: true },
    lastPath: { type: String, trim: true },
    client: { type: clientSchema, default: () => ({}) },
    firstSeen: { type: Date, default: Date.now },
    lastSeen: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model("Visitor", visitorSchema);
