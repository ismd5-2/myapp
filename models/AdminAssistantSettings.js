const mongoose = require("mongoose");
module.exports = mongoose.model(
  "AdminAssistantSettings",
  new mongoose.Schema(
    {
      _id: { type: String, default: "openai" },
      enabled: { type: Boolean, default: false },
      model: { type: String, default: "gpt-6-astra", maxlength: 200 },
      apiKey: { type: String, select: false, default: "" },
      defaultProfile: { type: String, default: "legacy" },
      jsonMode: { type: String, enum: ["schema", "object", "prompt"], default: "schema" },
      revision: { type: Number, default: 0 },
      timeoutSeconds: { type: Number, default: 60 },
      maxOutputTokens: { type: Number, default: 2200 },
      editorAllowed: { type: Boolean, default: false },
      maxRepairTokens: { type: Number, default: 8192 },
      temperature: { type: Number, default: null },
      dailyRequests: { type: Number, default: 0 },
      dailyTokens: { type: Number, default: 0 },
      inputPrice: { type: Number, default: null },
      outputPrice: { type: Number, default: null },
      capabilities: { type: mongoose.Schema.Types.Mixed }
    },
    { timestamps: true, versionKey: false }
  )
);
