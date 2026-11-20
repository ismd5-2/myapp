const mongoose = require("mongoose");
const { Schema } = mongoose;
const schema = new Schema(
  {
    uploader: { type: String, required: true },
    name: { type: String, required: true },
    mime: { type: String, required: true },
    bytes: { type: Buffer, select: false },
    chunks: { type: [Buffer], select: false, default: undefined },
    uploadSize: Number,
    uploadedSize: Number,
    ticket: Schema.Types.ObjectId,
    expiresAt: Date
  },
  { timestamps: true, versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ ticket: 1 });
module.exports = mongoose.model("SupportAttachment", schema);
