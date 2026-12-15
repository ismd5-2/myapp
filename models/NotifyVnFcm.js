"use strict";
const mongoose = require("mongoose");
const config = new mongoose.Schema(
  {
    _id: String,
    revision: String,
    enabled: Boolean,
    projectId: String,
    appId: String,
    encrypted: { type: String, select: false },
    checkedAt: Date,
    checkedOk: Boolean
  },
  { timestamps: true, versionKey: false, collection: "notifyvnfcmconfigs" }
);
const entry = new mongoose.Schema(
  {
    action: String,
    device: String,
    projectId: String,
    ok: Boolean,
    reason: String,
    at: { type: Date, default: Date.now, expires: 30 * 86400 }
  },
  { versionKey: false, collection: "notifyvnfcmlogs" }
);
module.exports = {
  Config: mongoose.model("NotifyVnFcmConfig", config),
  Log: mongoose.model("NotifyVnFcmLog", entry)
};
