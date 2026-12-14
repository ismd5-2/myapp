"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    repositoryId: { type: Number, default: null },
    event: { type: String, required: true },
    action: { type: String, default: "" },
    number: { type: Number, default: null },
    receivedAt: { type: Date, required: true, index: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } }
  },
  { versionKey: false }
);

module.exports = mongoose.model("GithubWebhookDelivery", schema);
