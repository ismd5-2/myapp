const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, required: true },
    digest: { type: String, required: true },
    database: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    result: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  { timestamps: true }
);
module.exports = mongoose.model("DatabaseTransferPreview", schema);
