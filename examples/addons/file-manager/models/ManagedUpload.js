module.exports = host => {
  const schema = new host.mongoose.Schema(
    {
      owner: { type: host.mongoose.Schema.Types.ObjectId, required: true, index: true },
      blob: { type: host.mongoose.Schema.Types.ObjectId, required: true },
      key: { type: String, required: true },
      name: String,
      folder: String,
      total: Number,
      offset: Number,
      createdAt: { type: Date, default: Date.now },
      expiresAt: { type: Date, required: true, index: true }
    },
    { versionKey: false }
  );
  // No TTL: retain the cleanup reference until orphan GridFS chunks have actually been deleted.
  return host.model("ManagedUpload", schema, "manageduploads");
};
