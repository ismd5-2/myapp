module.exports = host => {
  const { mongoose } = host;
  const schema = new mongoose.Schema(
    {
      owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
      kind: { type: String, enum: ["text", "file", "paste"], required: true, index: true },
      title: { type: String, default: "", maxlength: 160 },
      text: { type: String, default: "" },
      html: { type: String, default: "" },
      language: { type: String, default: "text", maxlength: 40 },
      filename: { type: String, default: "", maxlength: 180 },
      mime: { type: String, default: "application/octet-stream", maxlength: 120 },
      bytes: { type: Number, default: 0, min: 0 },
      data: { type: Buffer, select: false },
      expiresAt: { type: Date, default: null, index: true },
      maxDownloads: { type: Number, default: null, min: 1 },
      downloads: { type: Number, default: 0, min: 0 },
      isPublic: { type: Boolean, default: true, index: true }
    },
    { timestamps: true, versionKey: false }
  );
  schema.index({ owner: 1, createdAt: -1 });
  return host.model("ShareItem", schema);
};
