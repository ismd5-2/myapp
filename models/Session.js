/**
 * Phiên duyệt web của khách (analytics), khác với phiên đăng nhập AuthSession.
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
    language: String,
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

const sessionSchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true, unique: true, index: true },
    visitorId: { type: String, required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true, default: null },
    registeredAt: Date,
    firstPageAt: Date,
    entry: { type: mongoose.Schema.Types.Mixed, default: null },
    source: { type: mongoose.Schema.Types.Mixed, default: null },
    lastVisitAt: { type: Date, default: null },
    ip: { type: String, trim: true },
    userAgent: { type: String, trim: true },
    currentPath: { type: String, trim: true },
    client: { type: clientSchema, default: () => ({}) },
    startedAt: { type: Date, default: Date.now },
    lastActivity: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model("Session", sessionSchema);
