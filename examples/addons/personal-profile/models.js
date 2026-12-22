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
  // A track stays immutable across publication. Never load its bytes with the profile.
  const audio = new host.mongoose.Schema(
    {
      owner: { type: host.mongoose.Schema.Types.ObjectId, required: true },
      slot: Number,
      revision: Number,
      expiresAt: Date,
      mime: String,
      bytes: { type: Buffer, select: false }
    },
    { versionKey: false }
  );
  audio.index({ owner: 1, slot: 1 }, { unique: true });
  audio.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  return {
    Profile: host.model("Profile", schema),
    Selection: host.model("Homepage", selection),
    Audio: host.model("Audio", audio)
  };
};
