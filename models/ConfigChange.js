const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, required: true },
    note: { type: String, maxlength: 500, default: "" },
    keys: [String],
    environment: { type: String, default: "", maxlength: 80 },
    releaseSha: { type: String, default: "", maxlength: 40 },
    encrypted: { type: String, required: true }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ createdAt: -1, _id: -1 });
module.exports = mongoose.model("ConfigChange", schema);
