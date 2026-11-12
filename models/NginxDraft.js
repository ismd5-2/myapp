const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, required: true },
    host: { type: String, required: true },
    instance: { type: String, required: true },
    key: { type: String, required: true, maxlength: 40 },
    revision: { type: Number, default: 1 },
    value: { type: mongoose.Schema.Types.Mixed, required: true },
    purgeAt: { type: Date, default: () => new Date(Date.now() + 30 * 86400000), index: { expires: 0 } }
  },
  { timestamps: true }
);
schema.index({ actor: 1, host: 1, instance: 1, key: 1 }, { unique: true });
module.exports = mongoose.model("NginxDraft", schema);
