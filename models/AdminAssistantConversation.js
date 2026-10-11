const mongoose = require("mongoose");
const message = new mongoose.Schema(
  {
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, maxlength: 24000 },
    at: { type: Date, default: Date.now },
    evidenceAt: Date,
    proposals: {
      type: [
        {
          action: { type: String, enum: require("../services/adminAssistantCatalog").ids },
          reason: { type: String, maxlength: 500 },
          _id: false
        }
      ],
      default: []
    },
    usage: { type: mongoose.Schema.Types.Mixed }
  },
  { _id: false }
);
const schema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, maxlength: 120 },
    messages: { type: [message], default: [] },
    lease: { token: { type: String, select: false }, until: Date },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 86400000), index: { expires: 0 } }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ owner: 1, updatedAt: -1 });
module.exports = mongoose.model("AdminAssistantConversation", schema);
