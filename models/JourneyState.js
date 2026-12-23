"use strict";
const mongoose = require("mongoose");

// Two bounded records at most. A pending nonce is an internal cleanup marker,
// never a client-selected filename or a copy of a session.
const schema = new mongoose.Schema(
  {
    _id: { type: String, enum: ["read", "test"] },
    enabled: { type: Boolean, default: false },
    revision: { type: Number, default: 0 },
    slot: Number,
    lease: String,
    until: Date,
    pending: String,
    history: { type: [mongoose.Schema.Types.Mixed], default: [] }
  },
  { versionKey: false }
);
module.exports = mongoose.model("JourneyState", schema);
