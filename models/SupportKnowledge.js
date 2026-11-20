"use strict";

const mongoose = require("mongoose");
const { Schema } = mongoose;
const translation = new Schema({ title: String, summary: String, html: String }, { _id: false });

module.exports = mongoose.model(
  "SupportKnowledge",
  new Schema(
    {
      _id: String,
      kind: { type: String, enum: ["guide", "faq"], required: true, index: true },
      slug: { type: String, required: true },
      revision: { type: Number, required: true },
      topic: String,
      guide: String,
      vi: translation,
      en: translation,
      deleted: { type: Boolean, default: false }
    },
    { timestamps: true, optimisticConcurrency: true }
  )
);
