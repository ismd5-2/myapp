const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 80 },
    protocol: {
      type: String,
      enum: ["responses", "chat_completions", "anthropic", "gemini", "ollama"],
      required: true
    },
    jsonMode: { type: String, enum: ["schema", "object", "prompt"], default: "schema" },
    baseUrl: { type: String, required: true, maxlength: 1000 },
    model: { type: String, required: true, maxlength: 200 },
    apiKey: { type: String, select: false, default: "" },
    enabled: { type: Boolean, default: true },
    network: { type: String, enum: ["public", "trusted"], default: "public" },
    authMode: { type: String, enum: ["key", "none"], default: "key" },
    timeoutSeconds: { type: Number, default: 60, min: 5, max: 300 },
    maxOutputTokens: { type: Number, default: 2200, min: 128, max: 16384 },
    editorAllowed: { type: Boolean, default: false },
    maxRepairTokens: { type: Number, default: 8192, min: 128, max: 16384 },
    temperature: { type: Number, default: null, min: 0, max: 2 },
    dailyRequests: { type: Number, default: 100, min: 0, max: 10000 },
    dailyTokens: { type: Number, default: 0, min: 0, max: 100000000 },
    inputPrice: { type: Number, default: null, min: 0, max: 10000 },
    outputPrice: { type: Number, default: null, min: 0, max: 10000 },
    capabilities: { type: mongoose.Schema.Types.Mixed, default: {} },
    revision: { type: Number, default: 0 }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("AdminAssistantProfile", schema);
