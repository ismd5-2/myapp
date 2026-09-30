module.exports = host => {
  /** Metadata for QR Studio files stored on the addon-data volume. */
  const { mongoose } = host;

  const schema = new mongoose.Schema(
    {
      _id: String,
      addon: { type: String, default: "qr-studio", index: true },
      owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
      qr: { type: mongoose.Schema.Types.ObjectId, ref: host.modelName("AddonQrCode"), default: null, index: true },
      kind: { type: String, required: true, maxlength: 20 },
      name: { type: String, required: true, maxlength: 240 },
      mime: { type: String, required: true, maxlength: 160 },
      bytes: { type: Number, required: true },
      sha256: { type: String, required: true, maxlength: 64 }
    },
    { timestamps: true, versionKey: false }
  );

  schema.index({ addon: 1, owner: 1, createdAt: -1 });

  return host.model("AddonQrFile", schema, "addonqrfiles");
};
