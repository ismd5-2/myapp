const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    _id: String,
    label: String,
    collectionName: String,
    ownerField: { type: String, default: "" },
    retentionDays: { type: Number, default: null },
    readGrant: String,
    writeGrant: String,
    addon: { type: String, default: "" }
  },
  { versionKey: false }
);
module.exports = mongoose.model("TrashResource", schema);
