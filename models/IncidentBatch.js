const mongoose = require("mongoose");

const row = new mongoose.Schema(
  {
    incident: { type: mongoose.Schema.Types.ObjectId, required: true },
    revision: { type: String, required: true }
  },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, required: true },
    target: { type: String, required: true },
    note: { type: String, maxlength: 500, default: "" },
    selection: [row],
    scope: mongoose.Schema.Types.Mixed,
    cutoff: Date,
    cursor: mongoose.Schema.Types.ObjectId,
    total: Number,
    step: { type: Number, default: 0 },
    processed: { type: Number, default: 0 },
    done: { type: Boolean, default: false },
    result: {
      updated: Number,
      skipped: Number,
      unchanged: Number
    },
    expiresAt: { type: Date, required: true, expires: 0 }
  },
  { timestamps: true }
);

module.exports = mongoose.model("IncidentBatch", schema);
