const mongoose = require("mongoose");
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    revision: { type: Number, default: 0 },
    items: {
      type: [
        {
          _id: false,
          product: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceProduct", required: true },
          quantity: { type: Number, required: true, min: 1, max: 99 }
        }
      ],
      default: []
    }
  },
  { timestamps: true, versionKey: false }
);
module.exports = mongoose.model("CommerceCart", schema);
