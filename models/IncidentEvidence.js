"use strict";

const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    incidentId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "Incident" },
    recordType: { type: String, enum: ["audit", "system"], required: true },
    recordId: { type: mongoose.Schema.Types.ObjectId, required: true },
    note: { type: String, maxlength: 500, default: "" },
    reason: { type: String, maxlength: 240, default: "" },
    holdUntil: { type: Date, default: null },
    actor: { type: mongoose.Schema.Types.ObjectId, required: true, ref: "User" },
    revision: { type: Number, required: true, default: 0 },
    label: { type: String, maxlength: 160, default: "" },
    occurredAt: Date
  },
  { timestamps: true, versionKey: false }
);

schema.index({ incidentId: 1, recordType: 1, recordId: 1 }, { unique: true });
schema.index({ incidentId: 1, _id: -1 });
schema.index({ recordType: 1, recordId: 1, holdUntil: -1 });

module.exports = mongoose.model("IncidentEvidence", schema);
