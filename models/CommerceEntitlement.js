const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceOrder", required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceProduct", required: true },
    sku: { type: String, required: true },
    addon: { type: String, default: "" },
    kind: { type: String, required: true },
    units: { type: Number, required: true },
    status: { type: String, enum: ["active", "revoked"], default: "active" },
    expiresAt: { type: Date, default: null }
  },
  { timestamps: true, versionKey: false }
);
schema.index({ user: 1, order: 1, product: 1 }, { unique: true });
schema.index({ order: 1 });
schema.index({ user: 1, addon: 1, status: 1 });
module.exports = mongoose.model("CommerceEntitlement", schema);
