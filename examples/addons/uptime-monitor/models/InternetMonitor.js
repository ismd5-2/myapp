module.exports = host => {
  const { mongoose } = host;

  const historySchema = new mongoose.Schema(
    {
      at: { type: Date, required: true },
      status: { type: String, enum: ["up", "down"], required: true },
      statusCode: { type: Number, default: null },
      durationMs: { type: Number, default: null },
      message: { type: String, default: "", maxlength: 500 }
    },
    { _id: false }
  );

  const schema = new mongoose.Schema(
    {
      owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
      kind: { type: String, enum: ["uptime", "dns", "ssl"], required: true, index: true },
      name: { type: String, required: true, trim: true, maxlength: 120 },
      target: { type: String, required: true, trim: true, maxlength: 3000 },
      intervalMinutes: { type: Number, min: 1, max: 1440, default: 5 },
      enabled: { type: Boolean, default: true, index: true },
      nextRunAt: { type: Date, default: null, index: true },
      lastRunAt: { type: Date, default: null },
      lastStatus: { type: String, enum: ["unknown", "up", "down"], default: "unknown" },
      lastStatusCode: { type: Number, default: null },
      lastDurationMs: { type: Number, default: null },
      lastMessage: { type: String, default: "", maxlength: 500 },
      running: { type: Boolean, default: false },
      history: { type: [historySchema], default: [] }
    },
    { timestamps: true, versionKey: false }
  );

  schema.index({ enabled: 1, nextRunAt: 1 });
  schema.index({ owner: 1, kind: 1, createdAt: -1 });

  return host.model("InternetMonitor", schema, "internetmonitors");
};
