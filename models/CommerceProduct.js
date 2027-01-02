const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    sku: { type: String, required: true, unique: true, maxlength: 60 },
    name: { type: String, required: true, maxlength: 160 },
    description: { type: String, default: "", maxlength: 2000 },
    image: { type: Buffer, select: false },
    hasImage: { type: Boolean, default: false },
    category: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceCategory", default: null, index: true },
    kind: { type: String, enum: ["digital", "service", "addon"], required: true },
    price: { type: Number, required: true, min: 1, max: 1_000_000_000_000, validate: Number.isSafeInteger },
    active: { type: Boolean, default: false },
    delivery: { type: String, default: "", maxlength: 10000, select: false },
    addon: { type: String, default: "", maxlength: 50 },
    days: { type: Number, default: 0, min: 0, max: 3650, validate: Number.isSafeInteger },
    requirePurchase: { type: Boolean, default: false },
    revision: { type: Number, default: 1 },
    holds: { type: [{ _id: String, until: Date }], default: undefined },
    stockAt: Date,
    stockUntil: Date,
    stockReceipt: String,
    stockSource: String,
    stockBot: String,
    availableUnits: { type: Number, min: 0 },
    stockRevision: Number,
    sales: { type: Number, default: 0 }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("CommerceProduct", schema);
