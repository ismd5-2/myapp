module.exports = host => {
  /** Dynamic QR definitions owned by the built-in QR Studio addon. */
  const { mongoose } = host;

  const schema = new mongoose.Schema(
    {
      addon: { type: String, default: "qr-studio", index: true },
      owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
      publicId: { type: String, required: true, unique: true, index: true },
      customSlug: { type: String, maxlength: 64 },
      title: { type: String, required: true, maxlength: 160 },
      folder: { type: String, default: "", maxlength: 120, index: true },
      type: { type: String, required: true, maxlength: 40, index: true },
      content: { type: mongoose.Schema.Types.Mixed, required: true },
      searchText: { type: String, default: "", maxlength: 8000 },
      design: { type: mongoose.Schema.Types.Mixed, default: {} },
      fileIds: { type: [String], default: [] },
      active: { type: Boolean, default: true, index: true },
      startsAt: { type: Date, default: null },
      expiresAt: { type: Date, default: null },
      maxScans: { type: Number, default: null },
      scanCount: { type: Number, default: 0 },
      uniqueScanCount: { type: Number, default: 0 },
      lastScanAt: { type: Date, default: null }
    },
    { timestamps: true, versionKey: false }
  );

  schema.index({ customSlug: 1 }, { unique: true, partialFilterExpression: { customSlug: { $type: "string" } } });
  schema.index({ owner: 1, createdAt: -1 });
  schema.index({ owner: 1, folder: 1, updatedAt: -1 });
  schema.index({ owner: 1, updatedAt: -1, _id: -1 });

  return host.model("AddonQrCode", schema, "addonqrcodes");
};
