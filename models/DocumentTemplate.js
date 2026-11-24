const mongoose = require("mongoose");
module.exports = mongoose.model(
  "DocumentTemplate",
  new mongoose.Schema(
    {
      _id: String,
      revision: { type: Number, default: 0 },
      draft: mongoose.Schema.Types.Mixed,
      published: mongoose.Schema.Types.Mixed,
      history: { type: [mongoose.Schema.Types.Mixed], default: [] },
      draftArchives: { type: [mongoose.Schema.Types.Mixed], default: [] },
      updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
    },
    { timestamps: true, versionKey: false }
  )
);
