"use strict";
const mongoose = require("mongoose");

// Reuse the proven indexes and retention policy, never a provider's collections.
const schemas = { ...require("./Zalo"), ...require("./ZaloInbox") };
const models = {};
for (const [name, source] of Object.entries(schemas)) {
  const schema = source.schema.clone();
  if (name === "Bot")
    schema.add({ username: String, challenge: { type: String, select: false }, challengeUntil: Date, checkedAt: Date });
  if (name === "Event") schema.add({ replyAddress: { type: String, select: false } });
  if (name === "Target") schema.add({ roomKey: String });
  models[name] = mongoose.model("Telegram" + name, schema);
}
module.exports = models;
