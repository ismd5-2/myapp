const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: { type: Number, required: true },
    revision: { type: Number, default: 0 },
    draft: { type: mongoose.Schema.Types.Mixed, default: null },
    published: { type: mongoose.Schema.Types.Mixed, default: null },
    staticSyncPending: { type: Boolean, default: false },
    history: { type: [mongoose.Schema.Types.Mixed], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("ErrorPage", schema);
