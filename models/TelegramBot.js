"use strict";
const mongoose = require("mongoose");

// Reuse the proven indexes and retention policy, never a provider's collections.
const schemas = { ...require("./Zalo"), ...require("./ZaloInbox") };
const models = {};
for (const [name, source] of Object.entries(schemas)) {
  const schema = source.schema.clone();
  if (name === "Bot")
    schema.add({
      purpose: { type: String, enum: ["operations", "storefront"], default: "operations" },
      store: { type: mongoose.Schema.Types.Mixed, select: false },
      username: String,
      apiUpdates: { type: [String], default: undefined },
      apiConnections: Number,
      apiVersion: String,
      apiPending: mongoose.Schema.Types.Mixed,
      apiCapture: Boolean,
      apiRules: { type: String, select: false },
      challenge: { type: String, select: false },
      challengeUntil: Date,
      checkedAt: Date
    });
  if (name === "Event") schema.add({ replyAddress: { type: String, select: false } });
  if (name === "Target")
    schema.add({
      roomKey: String,
      storeAlerts: Boolean,
      storeLanguage: String,
      storeConsentAt: Date,
      storeStoppedAt: Date,
      storeReferral: String,
      storeCode: String,
      storeCheckout: String
    });
  models[name] = mongoose.model("Telegram" + name, schema);
}
module.exports = models;
