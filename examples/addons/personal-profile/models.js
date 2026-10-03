"use strict";
module.exports = host => {
  const schema = new host.mongoose.Schema(
    {
      _id: { type: host.mongoose.Schema.Types.ObjectId, ref: "User" },
      version: { type: Number, default: 0 },
      draft: host.mongoose.Schema.Types.Mixed,
      published: host.mongoose.Schema.Types.Mixed,
      publishedAt: Date
    },
    { timestamps: true, versionKey: false }
  );
  schema.index({ "published.slug": 1 }, { unique: true, sparse: true });
  const selection = new host.mongoose.Schema(
    {
      _id: String,
      owner: { type: host.mongoose.Schema.Types.ObjectId, ref: "User" }
    },
    { versionKey: false }
  );
  return { Profile: host.model("Profile", schema), Selection: host.model("Homepage", selection) };
};
