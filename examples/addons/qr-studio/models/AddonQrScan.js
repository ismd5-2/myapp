module.exports = host => {
  /** Per-scan analytics for dynamic QR codes. */
  const { mongoose } = host;

  const schema = new mongoose.Schema(
    {
      qr: { type: mongoose.Schema.Types.ObjectId, ref: host.modelName("AddonQrCode"), required: true, index: true },
      owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
      visitorHash: { type: String, required: true, maxlength: 64, index: true },
      ip: { type: String, default: "", maxlength: 128 },
      userAgent: { type: String, default: "", maxlength: 2000 },
      browser: { type: String, default: "Other", maxlength: 80 },
      os: { type: String, default: "Other", maxlength: 80 },
      device: { type: String, default: "Other", maxlength: 40 },
      language: { type: String, default: "", maxlength: 300 },
      referer: { type: String, default: "", maxlength: 2000 }
    },
    { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
  );

  schema.index({ qr: 1, createdAt: -1 });
  schema.index({ qr: 1, visitorHash: 1, createdAt: -1 });

  return host.model("AddonQrScan", schema, "addonqrscans");
};
