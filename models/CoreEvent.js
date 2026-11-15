const mongoose = require("mongoose");

const coreEventSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, index: true, trim: true, maxlength: 140 },
    source: { type: String, default: "core", index: true, maxlength: 100 },
    webhookPending: { type: Boolean, default: false, index: true },
    jobDeliveries: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    requestId: { type: String, default: "", trim: true, maxlength: 160, index: true },
    correlationId: { type: String, default: "", trim: true, maxlength: 160, index: true },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    resource: {
      type: { type: String, default: "", trim: true, maxlength: 80 },
      id: { type: String, default: "", trim: true, maxlength: 240 }
    },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true, versionKey: false }
);

coreEventSchema.index({ "jobDeliveries.status": 1, "jobDeliveries.nextAt": 1 });
coreEventSchema.index({ createdAt: 1 });
coreEventSchema.index({ "resource.type": 1, "resource.id": 1, createdAt: -1 });
coreEventSchema.index({ source: 1, createdAt: -1 });

module.exports = mongoose.model("CoreEvent", coreEventSchema);
