module.exports = host => {
  /** Private file bytes live in MongoDB, never under a publicly served directory. */
  const { mongoose } = host;
  const schema = new mongoose.Schema(
    {
      owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
      name: { type: String, required: true, maxlength: 180 },
      folder: { type: String, default: "", maxlength: 500 },
      kind: { type: String, enum: ["file", "folder"], default: "file" },
      bytes: { type: Number, default: 0 },
      data: { type: Buffer, select: false },
      blob: { type: mongoose.Schema.Types.ObjectId, select: false },
      uploadKey: String
    },
    { timestamps: true, versionKey: false }
  );
  schema.index({ owner: 1, folder: 1, name: 1 }, { unique: true });
  schema.index(
    { owner: 1, uploadKey: 1 },
    { unique: true, partialFilterExpression: { uploadKey: { $type: "string" } } }
  );
  return host.model("ManagedFile", schema, "managedfiles");
};
