const mongoose = require("mongoose");
module.exports = mongoose.model(
  "AdminAssistantSettings",
  new mongoose.Schema(
    {
      _id: { type: String, default: "openai" },
      enabled: { type: Boolean, default: false },
      model: { type: String, default: "gpt-6-astra", maxlength: 100 },
      apiKey: { type: String, select: false, default: "" }
    },
    { timestamps: true, versionKey: false }
  )
);
