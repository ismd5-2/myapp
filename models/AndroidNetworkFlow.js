const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    cleared: Boolean,
    device: { type: mongoose.Schema.Types.ObjectId, ref: "AndroidDevice", required: true },
    flowId: { type: String, required: true },
    sessionId: { type: String, required: true },
    seq: { type: Number, required: true },
    packageName: String,
    packageNames: [String],
    ip: String,
    port: Number,
    transport: String,
    hostname: String,
    hostnameSource: String,
    tlsOffered: String,
    tlsSelected: String,
    handshake: String,
    state: String,
    sentBytes: Number,
    receivedBytes: Number,
    startedAt: Number,
    updatedAt: Number,
    requestId: String,
    receivedAt: Date,
    expiresAt: { type: Date, required: true }
  },
  { versionKey: false }
);
schema.index({ device: 1, flowId: 1 }, { unique: true });
schema.index({ device: 1, _id: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model("AndroidNetworkFlow", schema);
