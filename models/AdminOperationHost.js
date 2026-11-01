const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    slot: { type: Number, required: true, unique: true, min: 1, max: 7 },
    label: { type: String, required: true, maxlength: 120 },
    environment: { type: String, enum: ["production", "test", "staging"], default: "production" },
    roles: { type: [String], default: [] },
    tags: { type: [String], default: [] },
    address: { type: String, required: true },
    port: { type: Number, default: 22 },
    username: { type: String, default: "root" },
    fingerprint: { type: String, required: true },
    keyEncrypted: { type: String, select: false, required: true },
    publicKey: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    revision: { type: Number, default: 1 }
  },
  { timestamps: true }
);
module.exports = mongoose.model("AdminOperationHost", schema);
