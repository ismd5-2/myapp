/**
 * Một lượt xem trang (dữ liệu thô của hệ thống analytics).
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

const visitSchema = new mongoose.Schema(
  {
    visitorId: { type: String, index: true },
    sessionId: { type: String, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true, default: null },
    source: { type: mongoose.Schema.Types.Mixed, default: null },
    ip: { type: String, trim: true },
    host: { type: String, trim: true },
    protocol: { type: String, trim: true },
    referer: { type: String, trim: true },
    path: { type: String, trim: true, index: true },
    method: { type: String, default: "GET" },
    statusCode: Number,
    contentPage: Boolean,
    visibleSpans: { type: [[Number]], default: undefined },
    userAgent: { type: String, trim: true },
    browser: { type: String, default: "Other" },
    browserVersion: { type: String, default: "" },
    os: { type: String, default: "Other" },
    osVersion: { type: String, default: "" },
    device: { type: String, enum: ["Desktop", "Mobile", "Tablet", "Other"], default: "Other" },
    isBot: { type: Boolean, default: false, index: true },
    language: { type: String, trim: true },
    headers: {
      secChUa: String,
      secChUaMobile: String,
      secChUaPlatform: String,
      dnt: String,
      saveData: String
    },
    pageTitle: { type: String, trim: true },
    client: { type: clientSchema, default: () => ({}) },
    durationMs: { type: Number, default: 0 },
    lastActivityAt: Date,
    endedAt: Date
  },
  { timestamps: true }
);

visitSchema.index({ createdAt: -1 });
visitSchema.index({ host: 1, createdAt: 1, _id: 1 }, { collation: { locale: "en", strength: 2 } });
visitSchema.index({ path: 1, createdAt: -1 });

module.exports = mongoose.model("Visit", visitSchema);
