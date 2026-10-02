module.exports = host => {
  const { mongoose } = host;

  const historySchema = new mongoose.Schema(
    {
      at: { type: Date, required: true },
      type: { type: String, enum: ["check", "change", "error", "recovery"], required: true },
      message: { type: String, required: true, maxlength: 1000 }
    },
    { _id: false }
  );

  const schema = new mongoose.Schema(
    {
      owner: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
      name: { type: String, required: true, trim: true, maxlength: 120 },
      domain: { type: String, required: true, trim: true, maxlength: 253 },
      intervalMinutes: { type: Number, min: 5, max: 1440, default: 60 },
      enabled: { type: Boolean, default: true, index: true },
      nextRunAt: { type: Date, default: null, index: true },
      lastRunAt: { type: Date, default: null },
      running: { type: Boolean, default: false },
      status: { type: String, enum: ["unknown", "ok", "error"], default: "unknown" },
      lastMessage: { type: String, default: "", maxlength: 1000 },
      signature: { type: String, default: "", maxlength: 128 },
      lastExpiryAlertDays: { type: Number, default: null },
      dns: {
        a: { type: [String], default: [] },
        aaaa: { type: [String], default: [] },
        ns: { type: [String], default: [] }
      },
      ssl: {
        authorized: { type: Boolean, default: false },
        fingerprint256: { type: String, default: "", maxlength: 256 },
        validFrom: { type: String, default: "", maxlength: 128 },
        validTo: { type: String, default: "", maxlength: 128 },
        issuer: { type: String, default: "", maxlength: 500 },
        daysRemaining: { type: Number, default: null }
      },
      history: { type: [historySchema], default: [] }
    },
    { timestamps: true, versionKey: false }
  );

  schema.index({ owner: 1, createdAt: -1 });
  schema.index({ enabled: 1, nextRunAt: 1 });

  return host.model("DnsSslMonitor", schema);
};
